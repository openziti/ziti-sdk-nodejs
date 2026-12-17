/*
Copyright NetFoundry Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

#include "ziti-nodejs.h"
#include <string.h>

// An item that will be generated here and passed into the JavaScript on_listen_client callback
typedef struct OnClientItem {

  int status;
  ziti_connection client;
  int64_t handle; // what JavaScript holds for the client (conn_handle_register), 0 if it has none
  int64_t js_arb_data;
  char *caller_id;
  uint8_t *app_data;
  size_t app_data_sz;

} OnClientItem;


// What a listener tells JavaScript, in the order it is posted: the kinds are the indexes of the callbacks that were
// given to ziti.listen
enum {
  LISTEN_EVENT_LISTEN = 0,
  LISTEN_EVENT_CLIENT,
  LISTEN_EVENT_CLIENT_CONNECT,
  LISTEN_EVENT_CLIENT_DATA,
  LISTEN_EVENT_COUNT
};

// The callbacks of a listener, held for as long as its threadsafe function: it calls them (see CallJs_listen_event)
typedef struct ListenCallbacks {
  napi_ref refs[LISTEN_EVENT_COUNT];
} ListenCallbacks;

typedef struct ListenEvent {
  int kind;
  void* payload;
} ListenEvent;

static void CallJs_on_listen(napi_env env, napi_value js_cb, void* context, void* data);
static void CallJs_on_listen_client(napi_env env, napi_value js_cb, void* context, void* data);
static void CallJs_on_listen_client_connect(napi_env env, napi_value js_cb, void* context, void* data);
static void CallJs_on_listen_client_data(napi_env env, napi_value js_cb, void* context, void* data);

// What the event of a client carries (everything but the listen status, which is a number in the pointer): the handlers
// copy what JavaScript gets, so the item is freed with the event.
static void free_event_payload(int kind, void* payload) {
  if (kind == LISTEN_EVENT_LISTEN || payload == NULL) return;
  OnClientItem* item = (OnClientItem*)payload;
  free(item->caller_id);
  free(item->app_data);
  free(item);
}

/**
 * Runs on the JS thread for every event of a listener, and passes it on to the callback of its kind.
 *
 * When the threadsafe function is finalized, Node.js runs listen_callbacks_finalize first and then calls this function
 * for each event still queued, with env == NULL. context then points at callbacks that are already freed, so it must
 * not be read when env is NULL (the handlers do not use it).
 */
static void CallJs_listen_event(napi_env env, napi_value js_cb, void* context, void* data) {
  (void) js_cb;
  ListenEvent* event = (ListenEvent*)data;
  ListenCallbacks* callbacks = (ListenCallbacks*)context;

  // env is NULL when Node.js is in its cleanup phase; the handlers then only free what the event carries
  napi_value callback = NULL;
  if (env != NULL && napi_get_reference_value(env, callbacks->refs[event->kind], &callback) != napi_ok) {
    env = NULL;
  }

  switch (event->kind) {
    case LISTEN_EVENT_LISTEN:         CallJs_on_listen(env, callback, context, event->payload); break;
    case LISTEN_EVENT_CLIENT:         CallJs_on_listen_client(env, callback, context, event->payload); break;
    case LISTEN_EVENT_CLIENT_CONNECT: CallJs_on_listen_client_connect(env, callback, context, event->payload); break;
    case LISTEN_EVENT_CLIENT_DATA:    CallJs_on_listen_client_data(env, callback, context, event->payload); break;
  }
  free_event_payload(event->kind, event->payload);
  free(event);
}

/**
 * The listener's threadsafe function is being finalized: Node.js calls this before it empties the queue, so calls that
 * are still queued reach CallJs_listen_event with env == NULL after the callbacks are freed here.
 */
static void listen_callbacks_finalize(napi_env env, void* data, void* hint) {
  (void) hint;
  ListenCallbacks* callbacks = (ListenCallbacks*)data;
  for (int i = 0; i < LISTEN_EVENT_COUNT; i++) {
    if (callbacks->refs[i] != NULL) {
      napi_delete_reference(env, callbacks->refs[i]);
    }
  }
  free(callbacks);
}

/**
 * Tells JavaScript about something that happened to the listener or to one of its clients. Everything goes through
 * one threadsafe function, so that JavaScript is told in the order the SDK told us.
 */
static void post_listen_event(ListenAddonData* addon_data, int kind, void* payload) {
  // released at the shutdown (listeners_shutdown): JavaScript is not told any more
  if (addon_data->tsfn_events == NULL) {
    free_event_payload(kind, payload);
    return;
  }

  ListenEvent* event = malloc(sizeof(*event));
  if (event == NULL) {
    ZITI_NODEJS_LOG(ERROR, "Unable to allocate a listen event");
    free_event_payload(kind, payload);
    return;
  }
  event->kind = kind;
  event->payload = payload;

  // The call into JavaScript will not have happened when this function returns, but it will be queued.
  napi_status nstatus = napi_call_threadsafe_function(addon_data->tsfn_events, event, napi_tsfn_blocking);
  if (nstatus != napi_ok) {
    ZITI_NODEJS_LOG(ERROR, "Unable to napi_call_threadsafe_function");
    free_event_payload(kind, payload);
    free(event);
  }
}


/**
 * This function is responsible for calling the JavaScript 'on_listen_client_data' callback function 
 * that was specified when the ziti_listen(...) was called from JavaScript.
 */
static void CallJs_on_listen_client_data(napi_env env, napi_value js_cb, void* context, void* data) {
  napi_status status;

  // This parameter is not used.
  (void) context;

  // Retrieve the OnClientItem created by the worker thread.
  OnClientItem* item = (OnClientItem*)data;
  ZITI_NODEJS_LOG(INFO, "CallJs_on_listen_client_data: client: %p, app_data: %p, len: %zu", item->client, item->app_data, item->app_data_sz);

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript
  if (env != NULL) {

    // const obj = {}
    napi_value undefined, js_client_item, js_client, js_buffer, js_arb_data;
    void* result_data;

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    status = napi_get_undefined(env, &undefined);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_get_undefined");
    }

    int rc = napi_create_object(env, &js_client_item);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create object");
    }

    // js_client_item.js_arb_data = js_arb_data
    if (item->js_arb_data) {
      rc = napi_create_int64(env, item->js_arb_data, &js_arb_data);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create obj.js_arb_data");
      }
      rc = napi_set_named_property(env, js_client_item, "js_arb_data", js_arb_data);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property status");
      }
      ZITI_NODEJS_LOG(DEBUG, "js_arb_data: %lld", (long long int)item->js_arb_data);
    } else {
      rc = napi_set_named_property(env, js_client_item, "js_arb_data", undefined);
    }

    // js_client_item.client = client
    napi_create_int64(env, item->handle, &js_client);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create js_client_item.client");
    }
    rc = napi_set_named_property(env, js_client_item, "client", js_client);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property client");
    }
    ZITI_NODEJS_LOG(DEBUG, "client: %p", item->client);

    // js_client_item.app_data = app_data
    if (NULL != item->app_data) {
      rc = napi_create_buffer_copy(env, item->app_data_sz, (const void*)item->app_data, (void**)&result_data, &js_buffer);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create js_client_item.app_data");
      }
      rc = napi_set_named_property(env, js_client_item, "app_data", js_buffer);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property app_data");
      }
    } else {
      rc = napi_set_named_property(env, js_client_item, "app_data", undefined);
    }
    ZITI_NODEJS_LOG(DEBUG, "app_data: %p", item->app_data);


    ZITI_NODEJS_LOG(INFO, "calling JS on_listen_client_data callback...");

    // Call the JavaScript function and pass it the data
    status = napi_call_function(
        env,
        undefined,
        js_cb,
        1,
        &js_client_item,
        NULL
      );
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_call_function");
    }

  }

}

static ssize_t on_listen_client_data(ziti_connection client, const uint8_t *data, ssize_t len) {

  ZITI_NODEJS_LOG(DEBUG, "on_listen_client_data: client: %p, data: %p, len: %zd", client, data, len);

  ListenAddonData* addon_data = (ListenAddonData*) ziti_conn_data(client);

  OnClientItem* item = memset(malloc(sizeof(*item)), 0, sizeof(*item));
  item->client = client;
  item->handle = conn_handle_of(client);
  item->js_arb_data = addon_data->js_arb_data;

  if ((NULL != data) && ((len > 0))) {
    item->app_data = calloc(1, len + 1);
    memcpy((void*)item->app_data, data, len);
    item->app_data_sz = len;
  }

  // The client is not closed here, and neither is its write side, whichever way it ended: the peer that ended its
  // side (EOF) can still be answered, and the SDK keeps a connection until ziti_close() and frees it when that is
  // done, so whoever closes it must do so once. JavaScript does, with ziti.close() (see lib/listen.js): this call
  // reaches it as a client with no data, which ZitiSocket turns into its destroy().
  if (len > 0) {
    /* NOP */
  }
  else if ((len == ZITI_EOF) || (len == ZITI_CONN_CLOSED)) {
      ZITI_NODEJS_LOG(DEBUG, "on_listen_client_data: client disconnected");
  }
  else {
      ZITI_NODEJS_LOG(ERROR, "on_listen_client_data: error: %zd(%s)", len, ziti_errorstr(len));
  }
  
  // Initiate the call into the JavaScript callback. 
  // The call into JavaScript will not have happened 
  // when this function returns, but it will be queued.
  post_listen_event(addon_data, LISTEN_EVENT_CLIENT_DATA, item);

  return len;
}


/**
 * This function is responsible for calling the JavaScript 'on_listen_client_connect' callback function 
 * that was specified when the ziti_listen(...) was called from JavaScript.
 */
static void CallJs_on_listen_client_connect(napi_env env, napi_value js_cb, void* context, void* data) {
  napi_status status;

  // This parameter is not used.
  (void) context;

  // Retrieve the OnClientItem created by the worker thread.
  OnClientItem* item = (OnClientItem*)data;
  ZITI_NODEJS_LOG(INFO, "CallJs_on_listen_client_connect: client: %p, status: %d", item->client, item->status);

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript
  if (env != NULL) {

    // const obj = {}
    napi_value undefined, js_client_item, js_client, js_clt_ctx, js_status, js_arb_data;

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    status = napi_get_undefined(env, &undefined);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_get_undefined");
    }

    int rc = napi_create_object(env, &js_client_item);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create object");
    }
    rc = napi_create_object(env, &js_clt_ctx);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create object");
    }

    // js_client_item.status = status
    rc = napi_create_int32(env, item->status, &js_status);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create obj.status");
    }
    rc = napi_set_named_property(env, js_client_item, "status", js_status);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property status");
    }
    ZITI_NODEJS_LOG(DEBUG, "status: %d", item->status);

    // js_client_item.js_arb_data = js_arb_data
    if (item->js_arb_data) {
      rc = napi_create_int64(env, item->js_arb_data, &js_arb_data);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create obj.js_arb_data");
      }
      rc = napi_set_named_property(env, js_client_item, "js_arb_data", js_arb_data);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property status");
      }
      ZITI_NODEJS_LOG(DEBUG, "js_arb_data: %lld", (long long int)item->js_arb_data);
    } else {
      rc = napi_set_named_property(env, js_client_item, "js_arb_data", undefined);
    }

    // js_client_item.client = client
    napi_create_int64(env, item->handle, &js_client);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create obj.client");
    }
    rc = napi_set_named_property(env, js_client_item, "client", js_client);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property req");
    }
    ZITI_NODEJS_LOG(DEBUG, "client: %p", item->client);

    // js_client_item.caller_id = caller_id
    if (NULL != item->caller_id) {
      napi_value js_caller_id;
      rc = napi_create_string_utf8(env, item->caller_id, NAPI_AUTO_LENGTH, &js_caller_id);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create obj.caller_id");
      }
      rc = napi_set_named_property(env, js_client_item, "caller_id", js_caller_id);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property caller_id");
      }
    }


    ZITI_NODEJS_LOG(INFO, "calling JS on_listen_client_connect callback...");

    // Call the JavaScript function and pass it the data
    status = napi_call_function(
        env,
        undefined,
        js_cb,
        1,
        &js_client_item,
        NULL
      );
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_call_function");
    }

  }
  // the item is freed with the event (see CallJs_listen_event)
}

static void on_listen_client_connect(ziti_connection client, int status) {

  ZITI_NODEJS_LOG(DEBUG, "on_listen_client_connect: client: %p, status: %d", client, status);

  ListenAddonData* addon_data = (ListenAddonData*) ziti_conn_data(client);

  OnClientItem* item = memset(malloc(sizeof(*item)), 0, sizeof(*item));
  item->status = status;
  item->client = client;
  item->handle = conn_handle_of(client);
  item->js_arb_data = addon_data->js_arb_data;
  // who is calling: the identity the dialer sent, which the SDK keeps on the connection ("" when it sent none)
  if (status == ZITI_OK) {
    const char *caller_id = ziti_conn_source_identity(client);
    if (NULL != caller_id) {
      item->caller_id = strdup(caller_id);
    }
  }

  // Initiate the call into the JavaScript callback. 
  // The call into JavaScript will not have happened 
  // when this function returns, but it will be queued.
  post_listen_event(addon_data, LISTEN_EVENT_CLIENT_CONNECT, item);

}

/**
 * This function is responsible for calling the JavaScript 'on_listen' callback function 
 * that was specified when the ziti_listen(...) was called from JavaScript.
 */
static void CallJs_on_listen(napi_env env, napi_value js_cb, void* context, void* data) {
  napi_status status;

  // This parameter is not used.
  (void) context;

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript
  if (env != NULL) {
    napi_value undefined, js_rc;

    ZITI_NODEJS_LOG(INFO, "CallJs_on_listen: data: %lld", (long long)data);

    // Retrieve the rc created by the worker thread.
    int64_t rc = (int64_t)data;
    status = napi_create_int64(env, (int64_t)rc, &js_rc);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Failed to napi_create_int64");
    }

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    status = napi_get_undefined(env, &undefined);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_get_undefined");
    }

    ZITI_NODEJS_LOG(INFO, "calling JS on_listen callback...");

    // Call the JavaScript function and pass it the rc
    status = napi_call_function(
        env,
        undefined,
        js_cb,
        1,
        &js_rc,
        NULL
      );
    ZITI_NODEJS_LOG(INFO, "returned from JS on_listen callback...");
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Failed to napi_call_function");
    }
  }
}


/**
 * This function is responsible for calling the JavaScript 'data' callback function 
 * that was specified when the ziti_dial(...) was called from JavaScript.
 */
static void CallJs_on_listen_client(napi_env env, napi_value js_cb, void* context, void* data) {
  napi_status status;

  // This parameter is not used.
  (void) context;

  // Retrieve the OnClientItem created by the worker thread.
  OnClientItem* item = (OnClientItem*)data;
  ZITI_NODEJS_LOG(INFO, "CallJs_on_listen_client: client: %p, status: %d, caller_id: %p, app_data: %p, app_data_sz: %zu", item->client, item->status, item->caller_id, item->app_data, item->app_data_sz);

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript and free the
  // items.
  if (env != NULL) {

    napi_value undefined;

    // const obj = {}
    napi_value js_client_item, js_client, js_clt_ctx, js_status, js_arb_data, js_caller_id, js_buffer;
    void* result_data;

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    status = napi_get_undefined(env, &undefined);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_get_undefined (3)");
    }

    int rc = napi_create_object(env, &js_client_item);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create object");
    }
    rc = napi_create_object(env, &js_clt_ctx);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create object");
    }

    // js_client_item.status = status
    rc = napi_create_int32(env, item->status, &js_status);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create obj.status");
    }
    rc = napi_set_named_property(env, js_client_item, "status", js_status);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property status");
    }
    ZITI_NODEJS_LOG(DEBUG, "status: %d", item->status);

    // js_client_item.js_arb_data = js_arb_data
    if (item->js_arb_data) {
      rc = napi_create_int64(env, item->js_arb_data, &js_arb_data);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create obj.js_arb_data");
      }
      rc = napi_set_named_property(env, js_client_item, "js_arb_data", js_arb_data);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property status");
      }
      ZITI_NODEJS_LOG(DEBUG, "js_arb_data: %lld", (long long)item->js_arb_data);
    } else {
      rc = napi_set_named_property(env, js_client_item, "js_arb_data", undefined);
    }

    // js_client_item.client = client
    napi_create_int64(env, item->handle, &js_client);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create obj.client");
    }
    rc = napi_set_named_property(env, js_client_item, "client", js_client);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property req");
    }
    ZITI_NODEJS_LOG(DEBUG, "client: %p", item->client);

    // js_clt_ctx.caller_id = caller_id
    if (NULL != item->caller_id) {
      rc = napi_create_string_utf8(env, (const char*)item->caller_id, strlen(item->caller_id), &js_caller_id);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create js_clt_ctx.caller_id");
      }
      rc = napi_set_named_property(env, js_clt_ctx, "caller_id", js_caller_id);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property caller_id");
      }
      ZITI_NODEJS_LOG(DEBUG, "caller_id: %s", item->caller_id);
    } else {
      rc = napi_set_named_property(env, js_clt_ctx, "caller_id", undefined);
    }

    // js_clt_ctx.app_data = app_data
    if (NULL != item->app_data) {
      rc = napi_create_buffer_copy(env, item->app_data_sz, (const void*)item->app_data, (void**)&result_data, &js_buffer);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to create js_clt_ctx.app_data");
      }
      rc = napi_set_named_property(env, js_clt_ctx, "app_data", js_buffer);
      if (rc != napi_ok) {
        napi_throw_error(env, "EINVAL", "failure to set named property app_data");
      }
    } else {
      rc = napi_set_named_property(env, js_clt_ctx, "app_data", undefined);
    }

    // js_client_item.clt_ctx = js_clt_ctx
    rc = napi_set_named_property(env, js_client_item, "clt_ctx", js_clt_ctx);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property js_clt_ctx");
    }
    ZITI_NODEJS_LOG(DEBUG, "js_clt_ctx added");

    // Call the JavaScript function and pass it the data
    status = napi_call_function(
        env,
        undefined,
        js_cb,
        1,
        &js_client_item,
        NULL
      );
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_call_function");
    }
  }
}



/**
 * Called by the SDK when a listener is closed, which it does once the listener is unbound and every client it accepted
 * is closed: nothing will use the add-on data of the listener or tell JavaScript about it any more. The threadsafe
 * function keeps the process alive until it is released, and delivers the events that are still queued first.
 */
// The listeners that the SDK has not closed yet, linked through ListenAddonData.next, so that the shutdown can close
// them (listeners_shutdown). All of this runs on the loop thread.
static ListenAddonData* listeners = NULL;

// The threadsafe function keeps the process alive until it is released, and delivers the events that are still queued
// first.
static void release_listen_tsfn(ListenAddonData* addon_data) {
  if (addon_data->tsfn_events != NULL) {
    napi_release_threadsafe_function(addon_data->tsfn_events, napi_tsfn_release);
    addon_data->tsfn_events = NULL;
  }
}

static void on_listener_closed(ziti_connection serv) {
  ListenAddonData* addon_data = (ListenAddonData*) ziti_conn_data(serv);
  for (ListenAddonData** p = &listeners; *p != NULL; p = &(*p)->next) {
    if (*p == addon_data) {
      *p = addon_data->next;
      break;
    }
  }
  release_listen_tsfn(addon_data);
  free(addon_data->service_name);
  free(addon_data);
}

// Once: the SDK frees the listener after it has called on_listener_closed, and that cannot happen before this.
static void close_listener(ListenAddonData* addon_data) {
  if (addon_data->closing) return;
  addon_data->closing = true;
  ziti_close(addon_data->server, on_listener_closed);
}

static ListenAddonData* find_listener(const void* addon_data) {
  for (ListenAddonData* l = listeners; l != NULL; l = l->next) {
    if (l == addon_data) return l;
  }
  return NULL;
}

// conn_handles_foreach: a connection whose data is a listener's is a client that it accepted and JavaScript holds.
// Its handle is left alone: the shutdown clears them all next.
static void close_listener_client(ziti_connection conn, void* ctx) {
  (void) ctx;
  if (find_listener(ziti_conn_data(conn)) != NULL) {
    ziti_close(conn, NULL);
  }
}

/**
 * Called by ztx_shutdown() before ziti_shutdown() and before the handles are cleared. Without it a listener is closed
 * only when the SDK tells it that Ziti is disabled, which it does only for a listener that is bound on a channel, and
 * a listener that is closed waits for the clients it accepted, which JavaScript can no longer close once its handles
 * are cleared. The threadsafe functions are released here, not when the SDK has closed the listener: the context may
 * be freed before it reaps the listener, and the process has to be able to end either way.
 */
void listeners_shutdown(void) {
  conn_handles_foreach(close_listener_client, NULL);
  for (ListenAddonData* l = listeners; l != NULL; l = l->next) {
    close_listener(l);
    release_listen_tsfn(l);
  }
}


/**
 * 
 */
void on_listen_client(ziti_connection serv, ziti_connection client, int status, const ziti_client_ctx *clt_ctx) {

  ZITI_NODEJS_LOG(INFO, "on_listen_client: client: %p, status: %d, clt_ctx: %p", client, status, clt_ctx);

  ListenAddonData* addon_data = (ListenAddonData*) ziti_conn_data(serv);
  int64_t handle = 0;

  if (status == ZITI_OK && addon_data->closing) {
    // the listener is going: nobody would accept or close the client
    ziti_close(client, NULL);
    return;
  }

  if (status == ZITI_OK) {

    ziti_conn_set_data(client, addon_data);

    // JavaScript refers to the client by this handle until the client is closed (see conn_handles.c)
    handle = conn_handle_register(client);
    if (handle == 0) {
      // JavaScript could never close a client that has no handle: turn it away
      ZITI_NODEJS_LOG(ERROR, "on_listen_client: unable to register the client, rejecting it");
      ziti_close(client, NULL);
      return;
    }

    const char *source_identity = clt_ctx->caller_id;
    if (source_identity != NULL) {
        ZITI_NODEJS_LOG(DEBUG, "on_listen_client: incoming connection from '%s'", source_identity );
    }
    else {
        ZITI_NODEJS_LOG(DEBUG, "on_listen_client: incoming connection from unidentified client" );
    }
    if (clt_ctx->app_data != NULL) {
        ZITI_NODEJS_LOG(DEBUG, "on_listen_client: got app data '%.*s'!", (int) clt_ctx->app_data_sz, clt_ctx->app_data );
    }

    ziti_accept(client, on_listen_client_connect, on_listen_client_data);
  
  } else {
    ZITI_NODEJS_LOG(DEBUG, "on_listen_client: failed to accept client: %s(%d)\n", ziti_errorstr(status), status );
  }

  OnClientItem* item = memset(malloc(sizeof(*item)), 0, sizeof(*item));
  item->status = status;
  item->js_arb_data = addon_data->js_arb_data;
  item->client = client;
  item->handle = handle;
  // The SDK reports an error on the listener (ZITI_DISABLED when Ziti shuts down, for one) with no client and no
  // context, and a client that did not send a caller id has none.
  if (NULL != clt_ctx && NULL != clt_ctx->caller_id) {
    item->caller_id = strdup(clt_ctx->caller_id);
  }
  if (NULL != clt_ctx && NULL != clt_ctx->app_data) {
    item->app_data_sz = clt_ctx->app_data_sz;
    item->app_data = calloc(1, clt_ctx->app_data_sz + 1);
    memcpy((void*)item->app_data, clt_ctx->app_data, clt_ctx->app_data_sz);
  }

  // Initiate the call into the JavaScript callback. 
  // The call into JavaScript will not have happened 
  // when this function returns, but it will be queued.
  post_listen_event(addon_data, LISTEN_EVENT_CLIENT, item);

  // The SDK tells the listener once that Ziti is disabled (there is no client then), and expects it to be closed.
  // Nothing follows: the listener is closed when the clients it accepted are, and then it is released.
  if (status == ZITI_DISABLED) {
    close_listener(addon_data);
  }
}


/**
 * 
 */
void on_listen(ziti_connection serv, int status) {

  ListenAddonData* addon_data = (ListenAddonData*) ziti_conn_data(serv);

  if (status == ZITI_OK) {
    ZITI_NODEJS_LOG(DEBUG, "on_listen: successfully bound to service[%s]", addon_data->service_name );
  }
  else {
    ZITI_NODEJS_LOG(DEBUG, "on_listen: failed to bind to service[%s]\n", addon_data->service_name );
  }

  // Initiate the call into the JavaScript callback. 
  // The call into JavaScript will not have happened 
  // when this function returns, but it will be queued.
  post_listen_event(addon_data, LISTEN_EVENT_LISTEN, (void*)(int64_t)status);   // Send the status over to the JS callback

  // A listener that is not bound is of no use: closing it releases what it holds, and the process may end. This has
  // to be the last thing here, the add-on data goes with the close.
  if (status != ZITI_OK) {
    close_listener(addon_data);
  }
}


/**
 * Makes the threadsafe function of a listener for the four callbacks that were given to ziti.listen. It owns the
 * references to the callbacks, and lets go of them when it ends.
 */
static napi_status create_listen_tsfn(napi_env env, napi_value* callbacks_js, ListenAddonData* addon_data) {
  ListenCallbacks* callbacks = calloc(1, sizeof(*callbacks));
  napi_status status = napi_ok;
  for (int i = 0; i < LISTEN_EVENT_COUNT && status == napi_ok; i++) {
    status = napi_create_reference(env, callbacks_js[i], 1, &callbacks->refs[i]);
  }

  napi_value work_name;
  if (status == napi_ok) {
    status = napi_create_string_utf8(env, "N-API listen", NAPI_AUTO_LENGTH, &work_name);
  }
  if (status == napi_ok) {
    status = napi_create_threadsafe_function(env, callbacks_js[LISTEN_EVENT_LISTEN], NULL, work_name, 0, 1,
                                             callbacks, listen_callbacks_finalize, callbacks,
                                             CallJs_listen_event, &addon_data->tsfn_events);
  }
  if (status != napi_ok) {
    listen_callbacks_finalize(env, callbacks, NULL);
  }
  return status;
}

/**
 * 
 */
napi_value _ziti_listen(napi_env env, const napi_callback_info info) {

  napi_status status;
  size_t argc = 6;
  napi_value args[6];
  status = napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to parse arguments");
    return NULL;
  }

  if (argc < 6) {
    napi_throw_error(env, "EINVAL", "Too few arguments");
    return NULL;
  }

  // Obtain service name
  size_t result;
  char ServiceName[256];  //TODO: make this smarter
  status = napi_get_value_string_utf8(env, args[0], ServiceName, 256, &result);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to get Service Name");
    return NULL;
  }
  ZITI_NODEJS_LOG(DEBUG, "ServiceName: %s", ServiceName);

  // Obtain (optional) arbitrary-data value
  int64_t js_arb_data;
  status = napi_get_value_int64(env, args[1], &js_arb_data);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to get js_arb_data");
    return NULL;
  }
  ZITI_NODEJS_LOG(DEBUG, "js_arb_data: %lld", (long long)js_arb_data);

  if (ztx == NULL) {
    napi_throw_error(env, "EINVAL", "ziti.init has to complete before ziti.listen");
    return NULL;
  }

  ListenAddonData* addon_data = calloc(1, sizeof(*addon_data));
  if (addon_data == NULL) {
    napi_throw_error(env, "ENOMEM", "Unable to allocate the listener");
    return NULL;
  }
  addon_data->js_arb_data = js_arb_data;

  if (create_listen_tsfn(env, &args[2], addon_data) != napi_ok) {
    free(addon_data);
    napi_throw_error(env, NULL, "Unable to napi_create_threadsafe_function");
    return NULL;
  }

  // Init a Ziti connection object, and attach our add-on data to it so we can 
  // pass context around between our callbacks, as propagate it all the way out
  // to the JavaScript callbacks
  addon_data->service_name = strdup(ServiceName);
  int rc = ziti_conn_init(ztx, &addon_data->server, addon_data);
  if (rc != ZITI_OK) {
    // nothing was listening: the threadsafe function has nothing to tell, and goes with what it holds
    napi_release_threadsafe_function(addon_data->tsfn_events, napi_tsfn_release);
    free(addon_data->service_name);
    free(addon_data);
    napi_throw_error(env, NULL, "failure in 'ziti_conn_init");
    return NULL;
  }
  addon_data->next = listeners;
  listeners = addon_data;

  // Start listening
  ZITI_NODEJS_LOG(DEBUG, "calling ziti_listen_with_options: %p, addon_data: %p", ztx, addon_data);
  ziti_listen_opts listen_opts = {
    .bind_using_edge_identity = false,
  };

  ziti_listen_with_options(addon_data->server, ServiceName, &listen_opts, on_listen, on_listen_client);
  // ziti_listen_with_options(addon_data->server, ServiceName, NULL, on_listen, on_listen_client);

  return NULL;
}



/**
 * 
 */
void expose_ziti_listen(napi_env env, napi_value exports) {
  napi_status status;
  napi_value fn;

  status = napi_create_function(env, NULL, 0, _ziti_listen, NULL, &fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to wrap native function '_ziti_listen");
  }

  status = napi_set_named_property(env, exports, "ziti_listen", fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to populate exports for 'ziti_listen");
  }

}


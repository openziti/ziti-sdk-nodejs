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
#include <stc/cstr.h>

// An item that will be generated here and passed into the JavaScript on_data callback. The data follows the item in
// the same allocation, so freeing the item frees the data. An item with `end` set has no data: it is the end of a
// ziti_connect_stream() connection, clean (status 0) or not (the error).
typedef struct OnDataItem {
  bool end;
  int status;

  size_t len;
  unsigned char buf[];

} OnDataItem;


// The connections that ziti_dial() made and that are not closed yet, linked through ConnAddonData.next.
// JavaScript closes every connection it holds with ziti.close(), but only these carry a ConnAddonData (the
// clients that a listener accepts carry its ListenAddonData), so this is how dial_close() tells them apart.
// All of this runs on the loop thread.
static ConnAddonData* dialed = NULL;

static bool is_dialed(const ConnAddonData* addon_data) {
  for (const ConnAddonData* p = dialed; p != NULL; p = p->next) {
    if (p == addon_data) return true;
  }
  return false;
}

// A tsfn keeps the process alive until it is released. Releasing delivers the calls that are still queued first.
static void release_conn_tsfns(ConnAddonData* addon_data) {
  if (addon_data->tsfn_on_connect != NULL) {
    napi_release_threadsafe_function(addon_data->tsfn_on_connect, napi_tsfn_release);
    addon_data->tsfn_on_connect = NULL;
  }
  if (addon_data->tsfn_on_data != NULL) {
    napi_release_threadsafe_function(addon_data->tsfn_on_data, napi_tsfn_release);
    addon_data->tsfn_on_data = NULL;
  }
}

/**
 * Called by the SDK when a dialed connection is closed: nothing will use its ConnAddonData any more.
 */
static void on_dial_closed(ziti_connection conn) {
  ConnAddonData* addon_data = (ConnAddonData*) ziti_conn_data(conn);

  for (ConnAddonData** p = &dialed; *p != NULL; p = &(*p)->next) {
    if (*p == addon_data) {
      *p = addon_data->next;
      break;
    }
  }
  release_conn_tsfns(addon_data);
  free(addon_data);
}

/**
 * ziti_close() for a connection that JavaScript holds: when ziti_dial() made it, its tsfns are released and
 * its ConnAddonData freed once the SDK has closed it.
 */
int dial_close(ziti_connection conn) {
  if (conn == NULL) {
    return ziti_close(conn, NULL);
  }
  // from here on JavaScript's handle is no good: the SDK frees the connection once it has closed it
  conn_handle_release(conn);
  return ziti_close(conn, is_dialed((ConnAddonData*) ziti_conn_data(conn)) ? on_dial_closed : NULL);
}


long on_data(struct ziti_conn *conn, const unsigned char *buf, long len);

/**
 * This function is responsible for calling the JavaScript 'connect' callback function 
 * that was specified when the ziti_dial(...) was called from JavaScript.
 *
 * The connection has no data callback until that function has returned, so what the service sends in the
 * meantime is held by the SDK, and JavaScript gets the connection before its data (the two are separate
 * threadsafe functions, and Node does not order calls across them).
 */
static void CallJs_on_connect(napi_env env, napi_value js_cb, void* context, void* data) {
  napi_status status;

  // This parameter is not used.
  (void) context;

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript
  if (env != NULL) {
    napi_value undefined, js_conn;

    ZITI_NODEJS_LOG(INFO, "data: %p", data);

    // Convert the handle of the connection to a napi_value.
    if (NULL != data) {
      // Retrieve the handle from the item created by the worker thread.
      int64_t handle = *(int64_t*)data;
      status = napi_create_int64(env, handle, &js_conn);
      if (status != napi_ok) {
        napi_throw_error(env, NULL, "Unable to napi_create_int64");
      }
    } else {
      status = napi_get_undefined(env, &js_conn) == napi_ok;
      if (status != napi_ok) {
        napi_throw_error(env, NULL, "Unable to napi_get_undefined (1)");
      }
    }

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    status = napi_get_undefined(env, &undefined);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_get_undefined (2)");
    }

    ZITI_NODEJS_LOG(INFO, "calling JS callback...");

    // Call the JavaScript function and pass it the ziti_connection
    status = napi_call_function(
        env,
        undefined,
        js_cb,
        1,
        &js_conn,
        NULL
      );
    ZITI_NODEJS_LOG(INFO, "returned from JS callback...");
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_call_function");
    }

    if (NULL != data) {
      // the JavaScript callback has had the connection: now the data may come. The connection is gone when that
      // callback closed it, or the SDK did.
      ziti_connection conn = conn_handle_lookup(*(int64_t*)data);
      if (conn != NULL) {
        int rc = ziti_conn_set_data_cb(conn, on_data);
        if (rc != ZITI_OK) {
          // the peer ended the connection while it had no data callback: tell on_data what it would have been told
          on_data(conn, NULL, rc);
        }
      }
    }
  }
  free(data);
}

// What ziti_connect_stream's connect callback is told: an error, or the handle of the connection.
typedef struct ConnectResult {
  int status;
  int64_t handle;
} ConnectResult;

/**
 * Calls the JavaScript 'connect' callback of ziti_connect_stream() as (err, handle): err is an Error and handle is
 * undefined when the dial failed.
 */
static void CallJs_on_connect_stream(napi_env env, napi_value js_cb, void* context, void* data) {
  (void) context;
  ConnectResult* result = (ConnectResult*) data;

  if (env != NULL) {
    napi_value undefined, argv[2];
    napi_get_undefined(env, &undefined);
    if (result->status == ZITI_OK) {
      argv[0] = undefined;
      napi_create_int64(env, result->handle, &argv[1]);
    } else {
      napi_value msg;
      napi_create_string_utf8(env, ziti_errorstr(result->status), NAPI_AUTO_LENGTH, &msg);
      napi_create_error(env, NULL, msg, &argv[0]);
      argv[1] = undefined;
    }
    napi_call_function(env, undefined, js_cb, 2, argv, NULL);
  }
  free(result);
}


/**
 * This function is responsible for calling the JavaScript 'data' callback function 
 * that was specified when the ziti_dial(...) was called from JavaScript.
 */
static void CallJs_on_data(napi_env env, napi_value js_cb, void* context, void* data) {
  napi_status status;

  // This parameter is not used.
  (void) context;

  // Retrieve the OnDataItem created by the worker thread.
  OnDataItem* item = (OnDataItem*)data;

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript and free the
  // items.
  if (env != NULL) {
    napi_value undefined, js_buffer, js_err = NULL;
    void* result_data;

    if (item->end) {
      // the end of a ziti_connect_stream() connection: (null), or (null, err) when it failed
      napi_get_null(env, &js_buffer);
      if (item->status != 0) {
        napi_value msg, code;
        napi_create_string_utf8(env, ziti_errorstr(item->status), NAPI_AUTO_LENGTH, &msg);
        napi_create_error(env, NULL, msg, &js_err);
        napi_create_int32(env, item->status, &code);
        napi_set_named_property(env, js_err, "status", code);
      }
    } else {
      // Convert the buffer to a napi_value.
      status = napi_create_buffer_copy(env,
                                item->len,
                                (const void*)item->buf,
                                (void**)&result_data,
                                &js_buffer);
      if (status != napi_ok) {
        napi_throw_error(env, NULL, "Unable to napi_create_buffer_copy");
      }
    }

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    status = napi_get_undefined(env, &undefined);
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_get_undefined (3)");
    }

    // Call the JavaScript function and pass it the data
    napi_value argv[2] = { js_buffer, js_err };
    status = napi_call_function(
        env,
        undefined,
        js_cb,
        js_err != NULL ? 2 : 1,
        argv,
        NULL
      );
    if (status != napi_ok) {
      napi_throw_error(env, NULL, "Unable to napi_call_function");
    }
  }
  // the item owns its data, whether JavaScript got it or not
  free(item);
}



/**
 * The end of a ziti_connect_stream() connection: on_data is called with null, once, and with the error too when
 * `status` is one (not 0). The call is queued after the data that came before it, on the same tsfn.
 */
static void report_end(ConnAddonData* addon_data, int status) {
  if (!addon_data->isStream || addon_data->endReported || addon_data->tsfn_on_data == NULL) return;
  addon_data->endReported = true;
  OnDataItem* item = calloc(1, sizeof(*item));
  item->end = true;
  item->status = status;
  if (napi_call_threadsafe_function(addon_data->tsfn_on_data, item, napi_tsfn_blocking) != napi_ok) {
    ZITI_NODEJS_LOG(ERROR, "Unable to napi_call_threadsafe_function");
    free(item);
  }
}

/**
 * This function is the callback invoked by the C-SDK when data arrives on the connection.
 */
long on_data(struct ziti_conn *conn, const unsigned char *buf, long len) {
  napi_status status;

  ConnAddonData* addon_data = (ConnAddonData*) ziti_conn_data(conn);

  ZITI_NODEJS_LOG(INFO, "len: %zd, conn: %p", len, conn);

  if (len == ZITI_EOF) {
    if (addon_data->isWebsocket) {
      ZITI_NODEJS_LOG(DEBUG, "skipping ziti_close on ZITI_EOF due to isWebsocket=true");
      return 0;
    } else if (addon_data->isStream) {
      // the peer is done sending, and can still be written to: JavaScript ends its side and closes the connection
      report_end(addon_data, 0);
      return 0;
    } else {
      dial_close(conn);
      return 0;
    }
  }
  else if (len < 0) {
    // a peer that closes the connection without ending its side first (ziti_close() sends no FIN) ends it with
    // ZITI_CONN_CLOSED: a clean end. Any other code is a failure.
    report_end(addon_data, len == ZITI_CONN_CLOSED ? 0 : (int) len);
    dial_close(conn);
    return 0;
  }
  else {

    OnDataItem* item = malloc(sizeof(*item) + len);
    item->end = false;
    item->status = 0;
    item->len = len;
    memcpy(item->buf, buf, len);

    // if (addon_data->isWebsocket) {
    //   hexDump("on_data", item->buf, item->len);
    // }

    // Initiate the call into the JavaScript callback. 
    // The call into JavaScript will not have happened 
    // when this function returns, but it will be queued.
    status = napi_call_threadsafe_function(
        addon_data->tsfn_on_data,        
        item,  // Send the data we received from the service on over to the JS callback
        napi_tsfn_blocking);
    if (status != napi_ok) {
      ZITI_NODEJS_LOG(ERROR, "Unable to napi_call_threadsafe_function");
      free(item);
    }

    return len;
  }
}


/**
 * 
 */
void on_connect(ziti_connection conn, int status) {
  napi_status nstatus;


  ConnAddonData* addon_data = (ConnAddonData*) ziti_conn_data(conn);
  void* the_handle = NULL;

  ZITI_NODEJS_LOG(DEBUG, "conn: %p, status: %o, isWebsocket: %o", conn, status, addon_data->isWebsocket);

  if (addon_data->isStream) {
    // ziti_connect_stream: its connect callback is told the status as well
    ConnectResult* result = malloc(sizeof(*result));
    result->status = status;
    result->handle = addon_data->handle;
    the_handle = result;
  } else if (status == ZITI_OK) {

    // Save the handle of the connection (what JavaScript holds for it) to the heap. The JavaScript marshaller
    // (CallJs) will free this item after having sent it to JavaScript.
    int64_t* handle = malloc(sizeof(*handle));
    *handle = addon_data->handle;
    the_handle = handle;
  }

    ZITI_NODEJS_LOG(DEBUG, "the_handle: %p", the_handle);

  // Initiate the call into the JavaScript callback. 
  // The call into JavaScript will not have happened 
  // when this function returns, but it will be queued.
  nstatus = napi_call_threadsafe_function(
      addon_data->tsfn_on_connect,
      the_handle,   // Send the handle of the connection over to the JS callback
      napi_tsfn_blocking);
    if (nstatus != napi_ok) {
      ZITI_NODEJS_LOG(ERROR, "Unable to napi_call_threadsafe_function");
      free(the_handle);
    }

  // The connect callback is called once, so this tsfn has done its job.
  napi_release_threadsafe_function(addon_data->tsfn_on_connect, napi_tsfn_release);
  addon_data->tsfn_on_connect = NULL;

  if (status != ZITI_OK) {
    // JavaScript was told that the dial failed, so it has no handle to close the connection with
    dial_close(conn);
  }
}


/**
 * The two threadsafe functions of a dialed connection: its connect callback (called by `connect_call_js`) and its data
 * callback. A tsfn keeps the process alive until it is released (see release_conn_tsfns). On failure it throws, and
 * frees addon_data.
 */
static bool create_conn_tsfns(napi_env env, ConnAddonData* addon_data,
                              napi_value js_connect_cb, napi_threadsafe_function_call_js connect_call_js,
                              napi_value js_data_cb) {
  napi_status status;
  napi_value work_name_connect, work_name_data;

  // Create strings to describe these asynchronous operations.
  status = napi_create_string_utf8(env, "N-API on_connect", NAPI_AUTO_LENGTH, &work_name_connect);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to napi_create_string_utf8");
    free(addon_data);
    return false;
  }

  // Convert the callback retrieved from JavaScript into a thread-safe function (tsfn) 
  // which we can call from a worker thread.
  status = napi_create_threadsafe_function(
      env, js_connect_cb, NULL, work_name_connect, 0, 1, NULL, NULL, NULL, connect_call_js,
      &(addon_data->tsfn_on_connect));
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to napi_create_threadsafe_function");
    free(addon_data);
    return false;
  }

  status = napi_create_string_utf8(env, "N-API on_data", NAPI_AUTO_LENGTH, &work_name_data);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to napi_create_string_utf8");
    release_conn_tsfns(addon_data);
    free(addon_data);
    return false;
  }

  status = napi_create_threadsafe_function(
      env, js_data_cb, NULL, work_name_data, 0, 1, NULL, NULL, NULL, CallJs_on_data,
      &(addon_data->tsfn_on_data));
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to napi_create_threadsafe_function");
    release_conn_tsfns(addon_data);
    free(addon_data);
    return false;
  }
  return true;
}

/**
 * 
 */
napi_value _ziti_dial(napi_env env, const napi_callback_info info) {

  napi_status status;
  size_t argc = 4;
  napi_value args[4];
  status = napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to parse arguments");
  }

  if (argc < 4) {
    napi_throw_error(env, "EINVAL", "Too few arguments");
    return NULL;
  }

  // Obtain service name
  size_t result;
  char ServiceName[256];  //TODO: make this smarter
  status = napi_get_value_string_utf8(env, args[0], ServiceName, 256, &result);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to get Service Name");
  }
  ZITI_NODEJS_LOG(DEBUG, "ServiceName: %s", ServiceName);

  // Obtain isWebsocket flag
  bool isWebsocket = false;
  status = napi_get_value_bool(env, args[1], &isWebsocket);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to get isWebsocket flag");
  }
  ZITI_NODEJS_LOG(DEBUG, "isWebsocket is: %o", isWebsocket);

  ConnAddonData* addon_data = memset(malloc(sizeof(*addon_data)), 0, sizeof(*addon_data));

  addon_data->isWebsocket = isWebsocket;

  if (!create_conn_tsfns(env, addon_data, args[2], CallJs_on_connect, args[3])) {
    return NULL;
  }

  // Init a Ziti connection object, and attach our add-on data to it so we can 
  // pass context around between our callbacks, as propagate it all the way out
  // to the JavaScript callbacks
  ziti_connection conn;
  int rc = ziti_conn_init(ztx, &conn, addon_data);
  if (rc != ZITI_OK) {
    napi_throw_error(env, NULL, "failure in 'ziti_conn_init");
    release_conn_tsfns(addon_data);
    free(addon_data);
    return NULL;
  }

  // JavaScript gets this handle with the connect callback: it is how it refers to the connection from now on
  addon_data->handle = conn_handle_register(conn);
  if (addon_data->handle == 0) {
    napi_throw_error(env, NULL, "Unable to register the connection");
    // the SDK keeps the connection until it is closed, and its data is about to be freed
    ziti_conn_set_data(conn, NULL);
    ziti_close(conn, NULL);
    release_conn_tsfns(addon_data);
    free(addon_data);
    return NULL;
  }

  // from here on dial_close() frees addon_data, once the SDK has closed the connection
  addon_data->next = dialed;
  dialed = addon_data;

  // Connect to the service
  ZITI_NODEJS_LOG(DEBUG, "calling ziti_dial: %p", ztx);
  // the data callback is set once JavaScript has the connection (see CallJs_on_connect)
  rc = ziti_dial(conn, ServiceName, on_connect, NULL);
  if (rc != ZITI_OK) {
    // on_connect will not be called
    dial_close(conn);
    napi_throw_error(env, NULL, "failure in 'ziti_dial");
    return NULL;
  }
  ZITI_NODEJS_LOG(DEBUG, "returned from ziti_dial: %p", ztx);

  return NULL;
}



// Reads a string argument into `out` (utf-8, all of it): false when the argument is not a string.
static bool get_string_arg(napi_env env, napi_value arg, cstr* out) {
  napi_valuetype type;
  size_t len = 0;
  if (napi_typeof(env, arg, &type) != napi_ok || type != napi_string) return false;
  if (napi_get_value_string_utf8(env, arg, NULL, 0, &len) != napi_ok) return false;
  cstr str = cstr_with_size((isize) len, '\0');
  if (napi_get_value_string_utf8(env, arg, cstr_data(&str), len + 1, &len) != napi_ok) {
    cstr_drop(&str);
    return false;
  }
  cstr_drop(out);
  *out = str;
  return true;
}

/**
 * Dials `service` for ziti_connect_stream(). `identity` and `dial_data` count as missing when they are empty. On
 * failure it throws, and leaves nothing behind (the callers' strings are theirs to drop).
 */
static void connect_stream(napi_env env, napi_value js_connect_cb, napi_value js_data_cb,
                           const cstr* service, const cstr* identity, cstr* dial_data) {
  if (ztx == NULL) {
    napi_throw_error(env, "EINVAL", "ziti context not initialized");
    return;
  }

  ConnAddonData* addon_data = memset(malloc(sizeof(*addon_data)), 0, sizeof(*addon_data));
  addon_data->isStream = true;
  if (!create_conn_tsfns(env, addon_data, js_connect_cb, CallJs_on_connect_stream, js_data_cb)) {
    return;
  }

  ziti_connection conn;
  int rc = ziti_conn_init(ztx, &conn, addon_data);
  if (rc != ZITI_OK) {
    napi_throw_error(env, NULL, "failure in 'ziti_conn_init");
    release_conn_tsfns(addon_data);
    free(addon_data);
    return;
  }

  // JavaScript gets this handle with the connect callback: it is how it refers to the connection from now on
  addon_data->handle = conn_handle_register(conn);
  if (addon_data->handle == 0) {
    napi_throw_error(env, NULL, "Unable to register the connection");
    // the SDK keeps the connection until it is closed, and its data is about to be freed
    ziti_conn_set_data(conn, NULL);
    ziti_close(conn, NULL);
    release_conn_tsfns(addon_data);
    free(addon_data);
    return;
  }

  // from here on dial_close() frees addon_data, once the SDK has closed the connection
  addon_data->next = dialed;
  dialed = addon_data;

  ziti_dial_opts opts = {
      .identity = cstr_is_empty(identity) ? NULL : cstr_str(identity),
      .stream = true,
      .app_data = cstr_is_empty(dial_data) ? NULL : cstr_data(dial_data), // the SDK copies it
      .app_data_sz = cstr_size(dial_data),
  };
  rc = ziti_dial_with_options(conn, cstr_str(service), &opts, on_connect, on_data);
  if (rc != ZITI_OK) {
    // on_connect will not be called
    dial_close(conn);
    napi_throw_error(env, NULL, "failure in 'ziti_dial");
  }
}

/**
 * ziti_connect_stream(service, identity, dialData, onConnect, onData): dials a service for lib/stream.js.
 * onConnect is called once as (err, handle); onData is called with a Buffer for each piece of data, and once with
 * null when the peer ends the connection, or with (null, err) when it fails (err.status is the SDK's code). The
 * connection stays open when the peer has only ended its side: JavaScript closes it. `identity` (the terminator to
 * dial) and `dialData` (data for the hosting side) may be undefined. It throws when the dial cannot be started, as
 * ziti_dial does.
 */
static napi_value _ziti_connect_stream(napi_env env, const napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok) {
    napi_throw_error(env, NULL, "Failed to parse arguments");
    return NULL;
  }
  if (argc < 5) {
    napi_throw_error(env, "EINVAL", "too few arguments, signature => (service, identity, dialData, onConnect, onData)");
    return NULL;
  }
  for (size_t i = 3; i < 5; i++) {
    napi_valuetype type;
    napi_typeof(env, args[i], &type);
    if (type != napi_function) {
      napi_throw_error(env, "EINVAL", "onConnect and onData must be functions");
      return NULL;
    }
  }

  cstr service = cstr_init(), identity = cstr_init(), dial_data = cstr_init();
  if (!get_string_arg(env, args[0], &service)) {
    napi_throw_error(env, "EINVAL", "service must be a string");
  } else {
    get_string_arg(env, args[1], &identity);
    get_string_arg(env, args[2], &dial_data);
    connect_stream(env, args[3], args[4], &service, &identity, &dial_data);
  }
  cstr_drop(&service);
  cstr_drop(&identity);
  cstr_drop(&dial_data);
  return NULL;
}


/**
 * 
 */
void expose_ziti_dial(napi_env env, napi_value exports) {
  napi_status status;
  napi_value fn;

  status = napi_create_function(env, NULL, 0, _ziti_dial, NULL, &fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to wrap native function '_ziti_dial");
  }

  status = napi_set_named_property(env, exports, "ziti_dial", fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to populate exports for 'ziti_dial");
  }

  status = napi_create_function(env, NULL, 0, _ziti_connect_stream, NULL, &fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to wrap native function '_ziti_connect_stream");
  }

  status = napi_set_named_property(env, exports, "ziti_connect_stream", fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to populate exports for 'ziti_connect_stream");
  }

}


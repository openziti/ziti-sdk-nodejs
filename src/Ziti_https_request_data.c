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
#include <ziti/ziti_src.h>

/**
 * What ziti.httpRequestData allocates for one write: this header, immediately followed by the bytes to send.
 * The SDK hands the bytes pointer back to on_req_body, which finds the header from it. Every write has a
 * callback of its own, so the threadsafe function belongs to the write, not to the request: a request's
 * next write would overwrite a slot in HttpsAddonData while the earlier write may not have been reported yet.
 */
typedef struct ReqBodyChunkHeader {
  napi_threadsafe_function tsfn_on_req_body;
} ReqBodyChunkHeader;

#define REQ_BODY_CHUNK_DATA(header) ((char*)(header) + sizeof(ReqBodyChunkHeader))
#define REQ_BODY_CHUNK_HEADER(data) ((ReqBodyChunkHeader*)((char*)(data) - sizeof(ReqBodyChunkHeader)))


/**
 * This function is responsible for calling the JavaScript on_resp_data callback function 
 * that was specified when the Ziti_https_request_data(...) was called from JavaScript.
 */
static void CallJs_on_req_body(napi_env env, napi_value js_cb, void* context, void* data) {

  ZITI_NODEJS_LOG(DEBUG, "entered");

  // This parameter is not used.
  (void) context;

  // Retrieve the HttpsRespBodyItem created by the worker thread.
  HttpsReqBodyItem* item = (HttpsReqBodyItem*)data;

  // env and js_cb may both be NULL if Node.js is in its cleanup phase, and
  // items are left over from earlier thread-safe calls from the worker thread.
  // When env is NULL, we simply skip over the call into Javascript
  if (env != NULL) {

    napi_value undefined;

    // Retrieve the JavaScript `undefined` value so we can use it as the `this`
    // value of the JavaScript function call.
    napi_get_undefined(env, &undefined);

    // const obj = {}
    napi_value js_http_item, js_req, js_status, js_body;
    int rc = napi_create_object(env, &js_http_item);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create object");
    }

    // obj.req = req
    napi_create_int64(env, (int64_t)item->req, &js_req);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create resp.req");
    }
    rc = napi_set_named_property(env, js_http_item, "req", js_req);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property req");
    }
    ZITI_NODEJS_LOG(DEBUG, "js_req: %p", item->req);

    // obj.code = status
    rc = napi_create_int32(env, item->status, &js_status);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create resp.status");
    }
    rc = napi_set_named_property(env, js_http_item, "status", js_status);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property status");
    }
    ZITI_NODEJS_LOG(DEBUG, "status: %zd", item->status);

    // obj.body = body
    rc = napi_create_int32(env, (int64_t)item->body, &js_body);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to create resp.body");
    }
    rc = napi_set_named_property(env, js_http_item, "body", js_body);
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to set named property body");
    }

    // Call the JavaScript function and pass it the HttpsReqBodyItem
    rc = napi_call_function(
      env,
      undefined,
      js_cb,
      1,
      &js_http_item,
      NULL
    );
    if (rc != napi_ok) {
      napi_throw_error(env, "EINVAL", "failure to invoke JS callback");
    }

  }

  // Free the HttpsReqBodyItem (but NOT item->body / the chunk buffer)
  // NOTE: We cannot free the chunk here because the C SDK may still be processing
  // the data through internal buffers/flushes. The chunk will be leaked, but freeing
  // it here causes use-after-free crashes in link_write_cb during timer-triggered flushes.
  // TODO: Track chunks and free them when the entire request completes (on EOF/error)
  if (item != NULL) {
    // item->body (chunk) intentionally NOT freed - SDK may still reference it
    free(item);
  }
}



// Forward declaration for client release helper
extern struct ListMap* HttpsClientListMap;
extern struct ListMap* getInnerListMapValueForKey(struct ListMap* collection, char* key);

/**
 * Tells JavaScript how a write ended, and releases the write's callback: it is called once per write.
 * The chunk itself stays allocated (see CallJs_on_req_body).
 */
static void report_req_body(HttpsAddonData* addon_data, tlsuv_http_req_t *req, char *body, ssize_t status) {
  ReqBodyChunkHeader* header = REQ_BODY_CHUNK_HEADER(body);

  HttpsReqBodyItem* item = calloc(1, sizeof(*item));
  ZITI_NODEJS_LOG(DEBUG, "new HttpsReqBodyItem is: %p", item);

  //  Grab everything off the tlsuv_http_resp_t that we need to eventually pass on to the JS on_resp_body callback.
  //  If we wait until CallJs_on_resp_body is invoked to do that work, the tlsuv_http_resp_t may have already been free'd by the C-SDK

  item->req = req;
  item->body = (void*)body;
  item->status = status;

  ZITI_NODEJS_LOG(DEBUG, "calling tsfn_on_req_body: %p", header->tsfn_on_req_body);

  // Initiate the call into the JavaScript callback.
  int rc = napi_call_threadsafe_function(
      header->tsfn_on_req_body,
      item,
      napi_tsfn_blocking);
  if (rc != napi_ok) {
    napi_throw_error(addon_data->env, "EINVAL", "failure to invoke JS callback");
  }

  napi_release_threadsafe_function(header->tsfn_on_req_body, napi_tsfn_release);
  header->tsfn_on_req_body = NULL;
}

/**
 * The SDK calls this once for every tlsuv_http_req_data that returned 0, with the chunk it was given,
 * whether the write succeeded or not.
 */
void on_req_body(tlsuv_http_req_t *req, char *body, ssize_t status) {

  ZITI_NODEJS_LOG(DEBUG, "status: %zd, body: %p", status, body);

  HttpsAddonData* addon_data = (HttpsAddonData*) req->data;
  ZITI_NODEJS_LOG(DEBUG, "addon_data is: %p", addon_data);

  // Decrement pending write count - the write operation is complete
  HttpsReq* httpsReq = addon_data->httpsReq;
  if (httpsReq != NULL && httpsReq->pending_write_count > 0) {
    httpsReq->pending_write_count--;
    ZITI_NODEJS_LOG(DEBUG, "pending_write_count decremented to %d, response_complete=%d",
                    httpsReq->pending_write_count, httpsReq->response_complete);

    // If response is complete AND all writes are done, release the client
    if (httpsReq->response_complete && httpsReq->pending_write_count == 0) {
      ZITI_NODEJS_LOG(DEBUG, "<--------- releasing client [%p] after final write completed", addon_data->httpsClient);
      addon_data->httpsClient->active = false;

      // NOTE: Do NOT mark client for purge on successful completion
      // Purging is only for error cases

      struct ListMap* clientListMap = getInnerListMapValueForKey(HttpsClientListMap, addon_data->scheme_host_port);
      if (clientListMap != NULL) {
        ZITI_NODEJS_LOG(DEBUG, "<-------- returning sem for client: [%p]", addon_data->httpsClient);
        uv_sem_post(&(clientListMap->sem));
      }
    }
  }

  report_req_body(addon_data, req, body, status);
}



/**
 * Send Body data over active HTTPS request
 * 
 * @param {string} [0] req
 * @param {string} [1] data (we expect a Buffer)
 * @param {func}   [2] JS on_write callback;      This is invoked from 'on_req_body' function above
 * 
 * @returns NULL
 */
napi_value _Ziti_http_request_data(napi_env env, const napi_callback_info info) {
  napi_status status;
  int rc;
  size_t argc = 3;
  napi_value args[3];
  status = napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to parse arguments");
  }

  if (argc < 3) {
    napi_throw_error(env, "EINVAL", "Too few arguments");
    return NULL;
  }

  ZITI_NODEJS_LOG(DEBUG, "_Ziti_http_request_data 1");

  // Obtain tlsuv_http_req_t
  int64_t js_req;
  status = napi_get_value_int64(env, args[0], &js_req);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to get Req");
  }
  ZITI_NODEJS_LOG(DEBUG, "_Ziti_http_request_data 2");
  ZITI_NODEJS_LOG(DEBUG, "js_req: %p", js_req);
  // tlsuv_http_req_t *r = (tlsuv_http_req_t*)js_req;
  HttpsReq* httpsReq = (HttpsReq*)js_req;
  ZITI_NODEJS_LOG(DEBUG, "httpsReq: %p", httpsReq);
  tlsuv_http_req_t *r = httpsReq->req;

  ZITI_NODEJS_LOG(DEBUG, "_Ziti_http_request_data 3");

  ZITI_NODEJS_LOG(DEBUG, "req: %p", r);

  HttpsAddonData* addon_data = httpsReq->addon_data;
  ZITI_NODEJS_LOG(DEBUG, "addon_data is: %p", addon_data);

  // If some kind of Ziti error previously occured on this request, then short-circuit now
  if (httpsReq->on_resp_has_fired && (httpsReq->respCode < 0)) {
    ZITI_NODEJS_LOG(DEBUG, "aborting due to previous error: %d", httpsReq->respCode);
    return NULL;
  }

  // Obtain data to write (we expect a Buffer)
  void*  buffer;
  size_t bufferLength;
  status = napi_get_buffer_info(env, args[1], &buffer, &bufferLength);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to get Buffer info");
  }
  ZITI_NODEJS_LOG(DEBUG, "bufferLength: %zd", bufferLength);

  // Since the underlying Buffer's lifetime is not guaranteed if it's managed by the VM, we will copy the chunk into our heap
  ReqBodyChunkHeader* header = calloc(1, sizeof(ReqBodyChunkHeader) + bufferLength + 1);
  char* chunk = REQ_BODY_CHUNK_DATA(header);
  memcpy(chunk, buffer, bufferLength);

  // Track the chunk so it can be freed when the request completes
  // (we can't free it in on_req_body because the C SDK may still be processing it)
  if (addon_data->pending_chunk_count < MAX_PENDING_CHUNKS) {
    addon_data->pending_chunks[addon_data->pending_chunk_count++] = header;
    ZITI_NODEJS_LOG(DEBUG, "tracked chunk %p at index %d", header, addon_data->pending_chunk_count - 1);
  } else {
    ZITI_NODEJS_LOG(ERROR, "too many pending chunks, chunk %p will be leaked", header);
  }

  // Obtain ptr to JS 'on_write' callback function
  napi_value js_write_cb = args[2];
  napi_value work_name;

  // Create a string to describe this asynchronous operation.
  status = napi_create_string_utf8(
    env,
    "N-API on_write",
    NAPI_AUTO_LENGTH,
    &work_name);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to napi_create_string_utf8");
  }

  // Convert the callback retrieved from JavaScript into a thread-safe function (tsfn)
  // which we can call from a worker thread. It belongs to this write, and is released once it is reported.
  rc = napi_create_threadsafe_function(
      env,
      js_write_cb,
      NULL,
      work_name,
      0,
      1,
      NULL,
      NULL,
      NULL,
      CallJs_on_req_body,
      &(header->tsfn_on_req_body)
  );
  if (rc != napi_ok) {
    napi_throw_error(env, "EINVAL", "Failed to create threadsafe_function");
    return NULL;
  }
  ZITI_NODEJS_LOG(DEBUG, "napi_create_threadsafe_function header->tsfn_on_req_body() : %p", header->tsfn_on_req_body);

  // Track pending write to prevent client reuse while write is in progress
  httpsReq->pending_write_count++;
  ZITI_NODEJS_LOG(DEBUG, "pending_write_count incremented to %d", httpsReq->pending_write_count);

  // Now, call the C-SDK to actually write the data over to the service
  rc = tlsuv_http_req_data(r, chunk, bufferLength, on_req_body );
  if (rc != 0) {
    // The SDK rejected the write and will not call on_req_body: report it here. The write never counted,
    // and the client is not touched: if the response completed earlier, it went back to the pool then.
    httpsReq->pending_write_count--;
    report_req_body(addon_data, r, chunk, rc);
  }

  return NULL;
}


void expose_ziti_https_request_data(napi_env env, napi_value exports) {
  napi_status status;
  napi_value fn;

  status = napi_create_function(env, NULL, 0, _Ziti_http_request_data, NULL, &fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to wrap native function '_Ziti_http_request_data");
  }

  status = napi_set_named_property(env, exports, "Ziti_http_request_data", fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to populate exports for 'Ziti_http_request_data");
  }

}

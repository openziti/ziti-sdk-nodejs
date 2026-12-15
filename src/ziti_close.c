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
#include <time.h> 


/**
 * ziti_close_write(handle): half-closes a connection (the FIN goes out after the writes that are queued; the peer's
 * data still comes in). Returns 0, or a negative code for a handle that is not an open connection (ZITI_CONN_CLOSED)
 * or that the SDK refuses.
 */
napi_value _ziti_close_write(napi_env env, const napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_value result;

  if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok) {
    napi_throw_error(env, NULL, "Failed to parse arguments");
    return NULL;
  }
  if (argc < 1) {
    napi_throw_error(env, "EINVAL", "Too few arguments");
    return NULL;
  }

  int64_t js_handle = 0;
  if (napi_get_value_int64(env, args[0], &js_handle) != napi_ok) {
    napi_throw_error(env, "EINVAL", "The connection must be a number");
    return NULL;
  }

  int32_t rc = ZITI_CONN_CLOSED;
  ziti_connection conn = conn_handle_lookup(js_handle);
  if (conn != NULL) {
    ZITI_NODEJS_LOG(DEBUG, "calling ziti_close_write for conn=%p", conn);
    rc = ziti_close_write(conn);
  } else {
    ZITI_NODEJS_LOG(DEBUG, "ziti_close_write: handle %lld is not an open connection", (long long) js_handle);
  }

  if (napi_create_int32(env, rc, &result) != napi_ok) {
    napi_throw_error(env, NULL, "Unable to create return value");
    return NULL;
  }
  return result;
}


/**
 * 
 */
napi_value _ziti_close(napi_env env, const napi_callback_info info) {
  napi_status status;
  size_t argc = 1;
  napi_value args[1];
  napi_value jsRetval;

  status = napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Failed to parse arguments");
  }

  if (argc < 1) {
    napi_throw_error(env, "EINVAL", "Too few arguments");
    return NULL;
  }

  // Obtain the handle of the connection
  int64_t js_handle = 0;
  status = napi_get_value_int64(env, args[0], &js_handle);
  if (status != napi_ok) {
    napi_throw_error(env, "EINVAL", "The connection must be a number");
    return NULL;
  }

  // A handle that is not the one of an open connection is refused: the connection is closed already (by the
  // application, or by the addon when the peer ended it) and the SDK has freed it.
  int32_t rc = ZITI_CONN_CLOSED;
  ziti_connection conn = conn_handle_lookup(js_handle);
  if (conn != NULL) {
    // Now, call the C-SDK to close the connection
    ZITI_NODEJS_LOG(DEBUG, "calling ziti_close for conn=%p", conn);
    dial_close(conn);
    rc = 0;
  } else {
    ZITI_NODEJS_LOG(DEBUG, "ziti_close: handle %lld is not an open connection", (long long) js_handle);
  }

  status = napi_create_int32(env, rc, &jsRetval);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to create return value");
  }

  return jsRetval;
}


/**
 * 
 */
void expose_ziti_close(napi_env env, napi_value exports) {
  napi_status status;
  napi_value fn;

  status = napi_create_function(env, NULL, 0, _ziti_close, NULL, &fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to wrap native function '_ziti_close");
  }

  status = napi_set_named_property(env, exports, "ziti_close", fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to populate exports for 'ziti_close");
  }

  status = napi_create_function(env, NULL, 0, _ziti_close_write, NULL, &fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to wrap native function '_ziti_close_write");
  }

  status = napi_set_named_property(env, exports, "ziti_close_write", fn);
  if (status != napi_ok) {
    napi_throw_error(env, NULL, "Unable to populate exports for 'ziti_close_write");
  }

}


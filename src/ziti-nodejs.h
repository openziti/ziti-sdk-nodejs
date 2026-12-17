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

#ifndef ZITI_ADD_ON_H
#define ZITI_ADD_ON_H

#include <stdio.h>
#include <assert.h>
#include <stdlib.h>
#include <tlsuv/tlsuv.h>
#include <tlsuv/http.h>
#include <tlsuv/websocket.h>

#define NAPI_EXPERIMENTAL
#include <node_api.h>

#include <ziti/ziti.h>
#include <ziti/ziti_log.h>
#include "utils.h"


#define NEWP(var, type) type *var = calloc(1, sizeof(type))


#ifdef _WIN32
#define _NO_CRT_STDIO_INLINE 1
  /* Windows - set up dll import/export decorators. */
# if defined(BUILDING_UV_SHARED)
    /* Building shared library. */
#   define UV_EXTERN __declspec(dllexport)
# elif defined(USING_UV_SHARED)
    /* Using shared library. */
#   define UV_EXTERN __declspec(dllimport)
# else
    /* Building static library. */
#   define UV_EXTERN /* nothing */
# endif


#define strcasecmp _stricmp
#define strncasecmp _strnicmp

#if !defined (strndup_DEFINED)
#define strndup_DEFINED
static char* strndup(char* p, size_t len) {
    char *s = malloc(len + 1);
    strncpy(s, p, len);
    s[len] = '\0';
    return s;
}
#endif // strndup_DEFINED


#elif __GNUC__ >= 4
# define UV_EXTERN __attribute__((visibility("default")))
#else
# define UV_EXTERN /* nothing */
#endif





/**
 * 
 */
typedef struct ConnAddonData {
  bool isWebsocket;
  bool isStream; // ziti_connect_stream: its connect callback gets (err, handle), and on_data is told of the end (null)
  bool endReported; // ziti_connect_stream: the end was reported to on_data (it is, once)
  napi_async_work work;
  napi_threadsafe_function tsfn_on_connect;
  napi_threadsafe_function tsfn_on_data;
  napi_threadsafe_function tsfn_on_write;
  napi_threadsafe_function tsfn_on_service_available;
  struct ConnAddonData *next; // ziti_dial.c: the dialed connections that are still open
  int64_t handle; // what JavaScript holds for the connection (conn_handle_register); whether it is still good is for conn_handle_lookup() to say
} ConnAddonData;

/**
 * 
 */
typedef struct ListenAddonData {
  char *service_name;
  int64_t js_arb_data;
  ziti_connection server;
  napi_async_work work;
  // The only threadsafe function of a listener: what it tells JavaScript (on_listen, on_listen_client,
  // on_listen_client_connect, on_listen_client_data) goes through it, in the order the SDK reported it. A threadsafe
  // function of each would not do: the runtime does not order the calls of one against those of another, and the
  // data of a client may be delivered before its accept. NULL once it is released.
  napi_threadsafe_function tsfn_events;
  bool closing; // ziti_close() was called for the listener
  struct ListenAddonData *next; // ziti_listen.c: the listeners that the SDK has not closed yet
} ListenAddonData;

/**
 * 
 */
typedef struct {
  napi_async_work work;
  napi_threadsafe_function tsfn_on_connect;
  napi_threadsafe_function tsfn_on_data;
  napi_threadsafe_function tsfn_on_write;
  tlsuv_src_t ziti_src;
  tlsuv_websocket_t ws;
  uv_connect_t req;
  uint32_t headers_array_length;
  char* header_name[100];
  char* header_value[100];
  char* service;
} WSAddonData;


// Constants for client pool management
enum { listMapCapacity = 50 };
enum { perKeyListMapCapacity = 25 };

struct key_value {
    char* key;
    void* value;
};

struct ListMap {
  struct   key_value kvPairs[listMapCapacity];
  size_t   count;
  uv_sem_t sem;
};

// An item that will be passed into the JavaScript on_resp callback
typedef struct HttpsRespItem {
  tlsuv_http_req_t *req;
  int code;
  char* status;
  tlsuv_http_hdr *headers;
} HttpsRespItem;

// An item that will be passed into the JavaScript on_resp_body callback
typedef struct HttpsRespBodyItem {
  tlsuv_http_req_t *req;
  const void *body;
  ssize_t len;
} HttpsRespBodyItem;

// An item that will be passed into the JavaScript on_req_body callback
typedef struct HttpsReqBodyItem {
  tlsuv_http_req_t *req;
  const void *body;
  ssize_t status;
} HttpsReqBodyItem;


typedef struct HttpsAddonData HttpsAddonData;

typedef struct HttpsReq {
  tlsuv_http_req_t *req;
  bool on_resp_has_fired;
  int respCode;
  HttpsAddonData *addon_data;
  // Track pending writes to prevent client reuse while writes are in progress
  int pending_write_count;
  bool response_complete;
} HttpsReq;

typedef struct {
  char* scheme_host_port;
  tlsuv_http_t client;
  tlsuv_src_t ziti_src;
  bool active;
  bool purge;
} HttpsClient;

// Maximum number of pending write chunks per request
#define MAX_PENDING_CHUNKS 64

struct HttpsAddonData {
  napi_env env;
  tlsuv_http_t client;
  tlsuv_http_req_t ziti_src;
  napi_threadsafe_function tsfn_on_req;
  napi_threadsafe_function tsfn_on_resp;
  napi_threadsafe_function tsfn_on_resp_body;
  HttpsRespItem* item;
  HttpsReq* httpsReq;
  uv_work_t uv_req;
  bool haveURL;
  char* service;
  char* scheme_host_port;
  char* method;
  char* path;
  uint32_t headers_array_length;
  char* header_name[100];
  char* header_value[100];
  HttpsClient* httpsClient;
  // Track pending write chunks so they can be freed when request completes
  void* pending_chunks[MAX_PENDING_CHUNKS];
  uint32_t pending_chunk_count;
} ;


#ifdef __cplusplus
extern "C" {
#endif

extern ziti_context ztx;
extern uv_loop_t *thread_loop;

extern uv_mutex_t client_pool_lock;

// extern void set_signal_handler();

extern void expose_ziti_close(napi_env env, napi_value exports);
extern void expose_ziti_dial(napi_env env, napi_value exports);
// ziti_close() for a connection that JavaScript holds: also frees what ziti_dial() allocated for it, and
// takes the connection's handle away (conn_handle_release), so JavaScript cannot use the connection after this
extern int dial_close(ziti_connection conn);

// conn_handles.c: what JavaScript holds for a connection is a handle (a number that is never handed out twice),
// not the address of the ziti_connection, which the SDK frees when the connection is closed.
// A connection gets its handle with conn_handle_register() and loses it with conn_handle_release(), when it is
// closed; conn_handle_lookup() is NULL for a handle that is not (or no longer) the one of an open connection,
// conn_handle_of() is 0 for a connection that has none. conn_handles_clear() forgets all of them (shutdown).
extern int64_t conn_handle_register(ziti_connection conn);
extern int64_t conn_handle_of(ziti_connection conn);
extern ziti_connection conn_handle_lookup(int64_t handle);
extern void conn_handle_release(ziti_connection conn);
extern void conn_handles_clear(void);
// calls cb for every connection that has a handle; cb must not register or release handles
extern void conn_handles_foreach(void (*cb)(ziti_connection conn, void *ctx), void *ctx);
extern void expose_ziti_enroll(napi_env env, napi_value exports);
extern void expose_ziti_sdk_version(napi_env env, napi_value exports);
extern void expose_ziti_init(napi_env env, napi_value exports);
extern void expose_ziti_init_external_auth(napi_env env, napi_value exports);
extern void expose_ziti_listen(napi_env env, napi_value exports);
// ziti_listen.c: closes every listener and the clients of theirs that JavaScript has not closed, and releases their
// threadsafe functions. For ztx_shutdown(), before the handles are cleared: the SDK tells a listener of the shutdown
// only when it is bound on a channel, and JavaScript cannot close a client after it.
extern void listeners_shutdown(void);
extern void expose_ziti_service_available(napi_env env, napi_value exports);
extern void expose_ziti_services_refresh(napi_env env, napi_value exports);
extern void expose_ziti_set_log_level(napi_env env, napi_value exports);
extern void expose_ziti_set_logger(napi_env env, napi_value exports);
extern void expose_get_ziti_service(napi_env env, napi_value exports);
extern void expose_ziti_shutdown(napi_env env, napi_value exports);
extern void expose_ziti_write(napi_env env, napi_value exports);
extern void expose_ziti_https_request(napi_env env, napi_value exports);
extern void expose_ziti_https_request_data(napi_env env, napi_value exports);
extern void expose_ziti_https_request_end(napi_env env, napi_value exports);
extern void expose_ziti_websocket_connect(napi_env env, napi_value exports);
extern void expose_ziti_websocket_write(napi_env env, napi_value exports);
extern void expose_ziti_websocket_close(napi_env env, napi_value exports);
extern void expose_ziti_websocket_ping(napi_env env, napi_value exports);
extern void expose_ziti_ext_auth_token(napi_env env, napi_value exports);

//
extern int tlsuv_websocket_init_with_src (uv_loop_t *loop, tlsuv_websocket_t *ws, tlsuv_src_t *src);

extern void track_service_to_hostname(const char* service_name, char* hostname, int port);

#ifdef __cplusplus
}
#endif

#endif /* ZITI_ADD_ON_H */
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

#include <ziti/model_collections.h>

// The connections that JavaScript holds a handle for, and are not closed yet. The SDK frees a connection once it
// is closed, and the address can then be given to the next one, so the handle is a number of its own (never
// handed out twice) and not the address: with the address, a second ziti.close() or a write after the close works
// on memory that is gone, or on another connection. All of this runs on the loop thread (the SDK shares the
// event loop of Node.js, so JavaScript calls and SDK callbacks are never concurrent).
//
// Two model_maps of the SDK index the same entry: one by handle (what JavaScript passes in), one by connection
// (what the SDK passes to a callback). The keys are the bytes of the int64_t and of the pointer, not a `long`
// (32 bits on Windows). The by_conn map owns the entries.
typedef struct HandleEntry {
  int64_t handle;
  ziti_connection conn;
} HandleEntry;

static model_map by_handle;
static model_map by_conn;
static int64_t last_handle = 0;

static HandleEntry* find_by_conn(ziti_connection conn) {
  return model_map_get_key(&by_conn, &conn, sizeof(conn));
}

int64_t conn_handle_register(ziti_connection conn) {
  if (conn == NULL) return 0;

  HandleEntry* e = find_by_conn(conn);
  if (e != NULL) return e->handle;

  e = calloc(1, sizeof(*e));
  if (e == NULL) return 0;
  e->handle = ++last_handle;
  e->conn = conn;
  model_map_set_key(&by_handle, &e->handle, sizeof(e->handle), e);
  model_map_set_key(&by_conn, &conn, sizeof(conn), e);
  return e->handle;
}

int64_t conn_handle_of(ziti_connection conn) {
  HandleEntry* e = conn != NULL ? find_by_conn(conn) : NULL;
  return e != NULL ? e->handle : 0;
}

ziti_connection conn_handle_lookup(int64_t handle) {
  if (handle <= 0) return NULL;
  HandleEntry* e = model_map_get_key(&by_handle, &handle, sizeof(handle));
  return e != NULL ? e->conn : NULL;
}

void conn_handle_release(ziti_connection conn) {
  HandleEntry* e = conn != NULL ? model_map_remove_key(&by_conn, &conn, sizeof(conn)) : NULL;
  if (e == NULL) return;

  model_map_remove_key(&by_handle, &e->handle, sizeof(e->handle));
  free(e);
}

void conn_handles_foreach(void (*cb)(ziti_connection conn, void *ctx), void *ctx) {
  MODEL_MAP_FOR(it, by_conn) {
    cb(((HandleEntry*) model_map_it_value(it))->conn, ctx);
  }
}

void conn_handles_clear(void) {
  model_map_clear(&by_handle, NULL);
  model_map_clear(&by_conn, free);
}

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

#ifndef MAXHOSTNAMELEN
#define MAXHOSTNAMELEN 1025
#endif

static napi_value z_get_service_for_addr(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value args[3] = {};
    NAPI_CHECK(env, "parse args", napi_get_cb_info(env, info, &argc, args, NULL, NULL));

    char proto[6] = {};
    size_t proto_len = 0;
    NAPI_CHECK(env, "get protocol", napi_get_value_string_utf8(env, args[0], proto, sizeof(proto), &proto_len));

    char host[MAXHOSTNAMELEN] = {};
    size_t host_len = 0;
    NAPI_CHECK(env, "get address", napi_get_value_string_utf8(env, args[1], host, sizeof(host), &host_len));

    int port = 0;
    NAPI_CHECK(env, "get port", napi_get_value_int32(env, args[2], &port));

    ziti_protocol zitiProtocol = ziti_protocols.value_of(proto);

    ziti_dial_opts dialOpts;
    const ziti_service *srv = ziti_dial_opts_for_addr(&dialOpts, ztx, zitiProtocol, host, port, NULL, 0);
    if (srv == NULL) {
        napi_throw_error(env, NULL, ziti_errorstr(ZITI_SERVICE_UNAVAILABLE));
        return NULL;
    }

    napi_value result;
    napi_create_object(env, &result);

    napi_value serviceName;
    NAPI_CHECK(env, "create service name", napi_create_string_utf8(env, srv->name, NAPI_AUTO_LENGTH, &serviceName));
    napi_set_named_property(env, result, "service", serviceName);
    if (dialOpts.identity) {
        napi_value identity;
        NAPI_CHECK(env, "create identity", napi_create_string_utf8(env, dialOpts.identity, NAPI_AUTO_LENGTH, &identity));
        napi_set_named_property(env, result, "identity", identity);
    }
    if (dialOpts.app_data) {
        napi_value data;
        NAPI_CHECK(env, "create data", napi_create_string_utf8(env, dialOpts.app_data, dialOpts.app_data_sz, &data));
        napi_set_named_property(env, result, "data", data);
    }

    free(dialOpts.app_data);
    free((void*)dialOpts.identity);

    return result;
}

ZNODE_EXPOSE(get_ziti_service, z_get_service_for_addr)

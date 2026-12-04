include(FetchContent)

if (WIN32)
    # nodejs contains all needed libuv stuff
    # trick TLSUV to link against it
    add_library(libuv::uv SHARED IMPORTED)
    set_target_properties(libuv::uv PROPERTIES
            IMPORTED_LOCATION ${NODE_LIB}
            IMPORTED_IMPLIB ${NODE_LIB}
    )
    set(TLSUV_LIBUV_LIB libuv::uv)
    set(TLSUV_TLSLIB openssl)
else (WIN32)
    # The SDK runs on node's own libuv loop, so every uv_* call has to land in the libuv inside
    # node. A libuv of our own on that loop breaks as soon as its version differs from node's:
    # node's uv__io_poll dies on watchers the other copy initialized (libuv 1.53 changed
    # uv__io_t, node 22/24 ship 1.51).
    #
    # So tlsuv gets a libuv::uv that carries node's libuv headers (see cmake/node-dist.cmake) and
    # nothing to link: uv_* stay undefined in the addon and bind to node when it loads the addon.
    #
    # What libuv's own cmake config used to add to the link line (the SDK may rely on it).
    set(LIBUV_SYSTEM_LIBS pthread m)
    if (CMAKE_SYSTEM_NAME STREQUAL "Linux")
        list(APPEND LIBUV_SYSTEM_LIBS dl rt)
    endif ()
    add_library(libuv::uv INTERFACE IMPORTED)
    set_target_properties(libuv::uv PROPERTIES
            INTERFACE_INCLUDE_DIRECTORIES "${NODE_UV_INCLUDE_DIR}"
            INTERFACE_LINK_LIBRARIES "${LIBUV_SYSTEM_LIBS}"
    )
endif (WIN32)

if (ZITI_SDK_DIR)
    add_subdirectory(${ZITI_SDK_DIR} ${CMAKE_CURRENT_BINARY_DIR}/ziti-sdk)
else (ZITI_SDK_DIR)
    FetchContent_Declare(ziti
            GIT_REPOSITORY https://github.com/openziti/ziti-sdk-c.git
            GIT_TAG 1.23.0
    )
    FetchContent_MakeAvailable(ziti)
endif ()



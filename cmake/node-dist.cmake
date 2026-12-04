# Fetch the Node headers of the Node that runs the build and, on Windows, the node.lib
# of the architecture being built, which differs when cross-compiling (see
# node_dist_lib_url).
#
# The SDK runs on Node's own libuv loop, so libuv symbols have to resolve to node, and
# node-api-headers has no uv.h. The libuv headers therefore come from the Node headers,
# which makes them those of the Node that builds. CI builds on the oldest supported
# Node, so using a libuv function that Node lacks fails the build, not the addon on a
# Node 22 host.
#
# Windows also needs node.lib: the Node-API import library generated from
# node-api-headers' .def only carries napi_* symbols, and node.lib has both. This is
# what cmake-js used to download. Elsewhere the undefined uv_* bind to the node
# executable when the addon is loaded.
#
#   node_dist_fetch(<version> <headers-url> [<lib-url>])
#
# sets NODE_DIST_INCLUDE_DIR (headers, contains node_api.h and uv.h), NODE_UV_INCLUDE_DIR
# (only uv.h and uv/: the dir above also carries openssl and zlib headers, which must
# not shadow the ones the SDK is built with) and NODE_LIB when <lib-url> is given.
# All downloads are verified against the SHASUMS256.txt published next to them.

# node_dist_lib_url(<out_var> <lib_url> <arch_id>)
#
# <lib_url> is the node.lib URL of the Node that runs the build, so it is for that
# Node's architecture. The addon needs the node.lib of the architecture it is built
# for, which differs when cross-compiling (arm64 on an x64 runner). Sets <out_var> to
# <lib_url> with its win-<arch> segment swapped for the one <arch_id> names, a
# CMAKE_C_COMPILER_ARCHITECTURE_ID value (MSVC: x64, ARM64, X86; MinGW, which CMake
# 4.1 started to report: x86_64, aarch64, i686). An empty <arch_id> (a compiler that
# reports none, e.g. MinGW on an older CMake) keeps <lib_url> as it is. Anything else
# fails the configure: linking the wrong architecture's node.lib must not be silent.
function(node_dist_lib_url out_var lib_url arch_id)
    if (arch_id STREQUAL "")
        set(${out_var} "${lib_url}" PARENT_SCOPE)
        return()
    endif ()
    if (arch_id STREQUAL "x64" OR arch_id STREQUAL "x86_64")
        set(dist_arch x64)
    elseif (arch_id STREQUAL "ARM64" OR arch_id STREQUAL "aarch64")
        set(dist_arch arm64)
    elseif (arch_id STREQUAL "X86" OR arch_id STREQUAL "i686")
        set(dist_arch x86)
    else ()
        message(FATAL_ERROR "no node.lib for target architecture '${arch_id}' "
                "(expected x64, ARM64, X86, or MinGW's x86_64, aarch64, i686)")
    endif ()
    set(lib_re "/win-[a-z0-9]+/node\\.lib$")
    if (NOT lib_url MATCHES "${lib_re}")
        message(FATAL_ERROR "cannot pick the ${dist_arch} node.lib: '${lib_url}' does not end in /win-<arch>/node.lib")
    endif ()
    string(REGEX REPLACE "${lib_re}" "/win-${dist_arch}/node.lib" lib_url "${lib_url}")
    set(${out_var} "${lib_url}" PARENT_SCOPE)
endfunction()

# download <url> to <dest> unless it is already there, checking the sha256 that
# <shasums> (the content of SHASUMS256.txt for <base_url>) lists for it
function(node_dist_download url dest base_url shasums)
    if (EXISTS ${dest})
        return()
    endif ()
    string(REPLACE "${base_url}/" "" name ${url})
    string(REPLACE "." "\\." name_re ${name})
    if (NOT shasums MATCHES "([0-9a-f]+)  ${name_re}\n")
        message(FATAL_ERROR "no checksum for ${name} in ${base_url}/SHASUMS256.txt")
    endif ()
    message(STATUS "downloading ${url}")
    file(DOWNLOAD ${url} ${dest} TLS_VERIFY ON EXPECTED_HASH SHA256=${CMAKE_MATCH_1} STATUS status)
    list(GET status 0 code)
    if (NOT code EQUAL 0)
        file(REMOVE ${dest})
        message(FATAL_ERROR "failed to download ${url}: ${status}")
    endif ()
endfunction()

function(node_dist_fetch version headers_url)
    set(lib_url ${ARGV2})
    set(dist_dir ${CMAKE_BINARY_DIR}/node-dist/${version})
    file(MAKE_DIRECTORY ${dist_dir})

    # not get_filename_component(): it would turn https:// into https:/
    string(REGEX REPLACE "/[^/]*$" "" base_url ${headers_url})
    set(shasums_file ${dist_dir}/SHASUMS256.txt)
    if (NOT EXISTS ${shasums_file})
        file(DOWNLOAD ${base_url}/SHASUMS256.txt ${shasums_file} TLS_VERIFY ON STATUS status)
        list(GET status 0 code)
        if (NOT code EQUAL 0)
            file(REMOVE ${shasums_file})
            message(FATAL_ERROR "failed to download ${base_url}/SHASUMS256.txt: ${status}")
        endif ()
    endif ()
    file(READ ${shasums_file} shasums)

    if (lib_url)
        node_dist_download(${lib_url} ${dist_dir}/node.lib ${base_url} "${shasums}")
    endif ()

    set(headers_tgz ${dist_dir}/node-${version}-headers.tar.gz)
    set(include_dir ${dist_dir}/node-${version}/include/node)
    if (NOT EXISTS ${include_dir}/uv.h)
        node_dist_download(${headers_url} ${headers_tgz} ${base_url} "${shasums}")
        file(ARCHIVE_EXTRACT INPUT ${headers_tgz} DESTINATION ${dist_dir})
    endif ()
    if (NOT EXISTS ${include_dir}/uv.h)
        message(FATAL_ERROR "${include_dir}/uv.h not found after unpacking ${headers_tgz}")
    endif ()

    set(uv_include_dir ${dist_dir}/uv-include)
    if (NOT EXISTS ${uv_include_dir}/uv.h)
        file(COPY ${include_dir}/uv.h ${include_dir}/uv DESTINATION ${uv_include_dir})
    endif ()

    set(NODE_DIST_INCLUDE_DIR ${include_dir} PARENT_SCOPE)
    set(NODE_UV_INCLUDE_DIR ${uv_include_dir} PARENT_SCOPE)
    if (lib_url)
        set(NODE_LIB ${dist_dir}/node.lib PARENT_SCOPE)
    endif ()
endfunction()

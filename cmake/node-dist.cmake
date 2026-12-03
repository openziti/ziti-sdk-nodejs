# Fetch node.lib and the Node headers for the Node that runs the build.
#
# Needed on Windows only. The SDK runs on Node's own libuv loop, so libuv symbols
# have to resolve to node.exe. The Node-API import library generated from
# node-api-headers' .def only carries napi_* symbols, and node-api-headers has no
# uv.h. node.lib has both. This is what cmake-js used to download.
#
#   node_dist_fetch(<version> <headers-url> <lib-url>)
#
# sets NODE_DIST_INCLUDE_DIR (headers, contains node_api.h and uv.h) and NODE_LIB.
# Both downloads are verified against the SHASUMS256.txt published next to them.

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

function(node_dist_fetch version headers_url lib_url)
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

    node_dist_download(${lib_url} ${dist_dir}/node.lib ${base_url} "${shasums}")

    set(headers_tgz ${dist_dir}/node-${version}-headers.tar.gz)
    set(include_dir ${dist_dir}/node-${version}/include/node)
    if (NOT EXISTS ${include_dir}/uv.h)
        node_dist_download(${headers_url} ${headers_tgz} ${base_url} "${shasums}")
        file(ARCHIVE_EXTRACT INPUT ${headers_tgz} DESTINATION ${dist_dir})
    endif ()
    if (NOT EXISTS ${include_dir}/uv.h)
        message(FATAL_ERROR "${include_dir}/uv.h not found after unpacking ${headers_tgz}")
    endif ()

    set(NODE_DIST_INCLUDE_DIR ${include_dir} PARENT_SCOPE)
    set(NODE_LIB ${dist_dir}/node.lib PARENT_SCOPE)
endfunction()

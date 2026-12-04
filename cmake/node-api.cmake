# Node-API build setup, replacing cmake-js.
#
# The Node-API headers come from the `node-api-headers` and `node-addon-api` devDependencies
# (run `npm install --ignore-scripts` first), so the addon is not tied to the Node that built
# it. The one thing that is downloaded per Node version is the libuv headers (and on Windows
# node.lib), see node-dist.cmake: the SDK shares Node's libuv loop.
#
# Outputs:
#   NODE_API_VERSION     - Node-API version the addon is compiled against
#   NODE_INCLUDE_DIRS    - include directories for the addon's own sources
#   NODE_UV_INCLUDE_DIR  - directory with only libuv's headers, from the Node that builds
#   NODE_LIB             - (Windows) import library for node.exe, see node-dist.cmake

set(NODE_API_VERSION 8)

find_program(NODE_EXECUTABLE node REQUIRED)

# Evaluate a JavaScript expression with node (cwd = project root, so that
# require() finds the project's node_modules) and return its output.
function(node_eval out expr)
    execute_process(
            COMMAND ${NODE_EXECUTABLE} -p "${expr}"
            WORKING_DIRECTORY ${PROJECT_SOURCE_DIR}
            OUTPUT_VARIABLE result
            ERROR_VARIABLE error
            RESULT_VARIABLE rc
            OUTPUT_STRIP_TRAILING_WHITESPACE
    )
    if (NOT rc EQUAL 0)
        message(FATAL_ERROR "`node -p \"${expr}\"` failed: ${error}\n"
                "Run `npm install --ignore-scripts` in ${PROJECT_SOURCE_DIR} first.")
    endif ()
    set(${out} "${result}" PARENT_SCOPE)
endfunction()

# node-addon-api reports its include_dir relative to the working directory
node_eval(NODE_ADDON_API_DIR "require('node-addon-api').include_dir")
get_filename_component(NODE_ADDON_API_DIR "${NODE_ADDON_API_DIR}" ABSOLUTE BASE_DIR "${PROJECT_SOURCE_DIR}")

# The Node headers (they carry uv.h, which node-api-headers does not) and, on Windows, node.lib
include(${CMAKE_CURRENT_LIST_DIR}/node-dist.cmake)
node_eval(node_version "process.version")
node_eval(node_headers_url "process.release.headersUrl")
if (WIN32)
    node_eval(node_lib_url "process.release.libUrl")
    # node.lib of the architecture being built, not of the Node that runs the build
    node_dist_lib_url(node_lib_url "${node_lib_url}" "${CMAKE_C_COMPILER_ARCHITECTURE_ID}")
    node_dist_fetch(${node_version} ${node_headers_url} ${node_lib_url})
    set(NODE_INCLUDE_DIRS ${NODE_DIST_INCLUDE_DIR} ${NODE_ADDON_API_DIR})
else ()
    node_dist_fetch(${node_version} ${node_headers_url})
    node_eval(NODE_API_HEADERS_DIR "require('node-api-headers').include_dir")
    set(NODE_INCLUDE_DIRS ${NODE_API_HEADERS_DIR} ${NODE_ADDON_API_DIR})
endif ()

cmake_minimum_required(VERSION 3.19)
cmake_policy(SET CMP0091 NEW)
cmake_policy(SET CMP0042 NEW)

include(cmake/variables.cmake)

message(NOTICE "branch: ${ZITI_BRANCH}/${ZITI_COMMIT}")

project (ziti_sdk_nodejs)

include(cmake/node-api.cmake)

configure_file(
        ${CMAKE_CURRENT_SOURCE_DIR}/src/build_config.h.in
        ${CMAKE_CURRENT_BINARY_DIR}/include/build_config.h
)

if (WIN32)
  # make sure TLSUV picks it up
  include_directories(${NODE_DIST_INCLUDE_DIR})
endif (WIN32)

file(GLOB SOURCE_FILES ./src/*.c)

# loadable module, node resolves the napi_* symbols when it loads it
add_library(${PROJECT_NAME} MODULE ${SOURCE_FILES})
set_target_properties(${PROJECT_NAME} PROPERTIES
        PREFIX ""
        SUFFIX ".node"
        C_STANDARD 11
        POSITION_INDEPENDENT_CODE ON
        # build/Debug or build/Release: where lib/ziti.js and node-pre-gyp look for the addon
        LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/$<CONFIG>
        RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/$<CONFIG>
)

target_include_directories(${PROJECT_NAME}
        PRIVATE ${CMAKE_CURRENT_BINARY_DIR}/include
        PRIVATE ${NODE_INCLUDE_DIRS}
)

target_compile_definitions(${PROJECT_NAME}
        PRIVATE ZITI_LOG_MODULE="ziti-njs"
        PRIVATE NAPI_VERSION=${NODE_API_VERSION}
)

add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/deps)

target_link_libraries(${PROJECT_NAME} PRIVATE ziti)

if (APPLE)
  # napi_* are provided by the node executable at load time
  target_link_options(${PROJECT_NAME} PRIVATE "LINKER:-undefined,dynamic_lookup")
endif (APPLE)

if (WIN32)
  target_compile_definitions(${PROJECT_NAME} PRIVATE WIN32_LEAN_AND_MEAN)
  # node.exe is delay-loaded, the hook points it at whatever executable hosts the addon
  target_sources(${PROJECT_NAME} PRIVATE src/win_delay_load_hook.cc)
  target_link_libraries(${PROJECT_NAME} PRIVATE ${NODE_LIB} delayimp dbghelp version ntdll)
  target_link_options(${PROJECT_NAME} PRIVATE /DELAYLOAD:node.exe)
endif (WIN32)

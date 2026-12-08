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


/**
 * close()
 *
 * Closes the connection of a handle (what ziti.dial and ziti.listen give out). A connection is closed once: a
 * handle that is not the one of an open connection (it was closed already, by the application or by the addon
 * when the peer ended it) is refused with a negative code, nothing else happens.
 *
 * @param {number} conn - the handle of the connection
 * @returns {number} 0 when the connection was closed, a negative error code when it was closed already
 */
const close = ( conn ) => {

  return ziti.ziti_close( conn );

};

exports.close = close;

// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
// Copyright (c) 2026 2351485 ALBERTA INC.

import { NATIVE_HOST_NAME, type FrameTransport } from "./channel.js";
import type { ExtPort, WebExtApi } from "./webext.js";

/** FrameTransport over a browser native-messaging port. The browser
 * itself frames the pipe (length-prefixed); this wrapper only moves
 * JSON objects. */
export class NativeTransport implements FrameTransport {
  private port: ExtPort;
  private frameCbs: Array<(frame: Record<string, unknown>) => void> = [];
  private closeCbs: Array<() => void> = [];

  /** Open the native-messaging port to the desktop host and wire its message and disconnect events. */
  constructor(api: WebExtApi) {
    this.port = api.runtime.connectNative(NATIVE_HOST_NAME);
    this.port.onMessage.addListener((message) => {
      const frame = message as Record<string, unknown>;
      for (const cb of this.frameCbs) cb(frame);
    });
    this.port.onDisconnect.addListener(() => {
      for (const cb of this.closeCbs) cb();
    });
  }

  /** Send one frame object over the native-messaging port. */
  post(frame: Record<string, unknown>): void {
    this.port.postMessage(frame);
  }

  /** Register a callback for frames arriving from the host. */
  onFrame(cb: (frame: Record<string, unknown>) => void): void {
    this.frameCbs.push(cb);
  }

  /** Register a callback for the port closing. */
  onClose(cb: () => void): void {
    this.closeCbs.push(cb);
  }

  /** Disconnect the native-messaging port, ignoring errors when it is already gone. */
  close(): void {
    try {
      this.port.disconnect();
    } catch {
      /* already gone */
    }
  }
}

package com.claritypledge.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * P1738 Solution 9: replaces Capacitor's built-in "CapacitorHttp" plugin with one that has no methods, so a page can
 * call none of them. Registered after the built-ins (MainActivity), it takes the same name in the bridge's map.
 * The site does not use it; the built-in would let any script on the site send requests from the phone to any address.
 */
@CapacitorPlugin(name = "CapacitorHttp")
public class OffHttpPlugin extends Plugin {}

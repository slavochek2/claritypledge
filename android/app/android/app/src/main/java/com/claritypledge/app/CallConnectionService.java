package com.claritypledge.app;

import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.PhoneAccountHandle;
import android.util.Log;

/** P1738 Solution 6: Telecom's side of the self-managed Clarity call. Bound only by the system (BIND_TELECOM_CONNECTION_SERVICE). */
public class CallConnectionService extends ConnectionService {
    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        CallConnection c = new CallConnection();
        c.setActive();
        Log.i(CallRing.TAG, "telecom: call active");
        return c;
    }

    @Override
    public void onCreateOutgoingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        // Another call is up (for example a phone call in progress): the Clarity call goes on as a page, without hold.
        Log.i(CallRing.TAG, "telecom: call refused by the system");
    }
}

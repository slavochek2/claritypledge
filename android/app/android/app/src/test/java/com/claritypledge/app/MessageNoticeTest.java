package com.claritypledge.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

/** P1930: what a message push must carry. */
public class MessageNoticeTest {
    private static final String CONV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private static final String USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    private static Map<String, String> push() {
        Map<String, String> d = new HashMap<>();
        d.put("type", "message");
        d.put("conv", CONV);
        d.put("for", USER);
        d.put("title", " Ana Lima ");
        d.put("body", "See you at 9");
        return d;
    }

    private static MessageNotice with(String key, String value) {
        Map<String, String> d = push();
        d.put(key, value);
        return MessageNotice.from(d);
    }

    @Test
    public void readsAWellFormedPush() {
        MessageNotice m = MessageNotice.from(push());
        assertNotNull(m);
        assertEquals(CONV, m.conv);
        assertEquals(USER, m.forUser);
        assertEquals("Ana Lima", m.title);
        assertEquals("See you at 9", m.body);
        assertEquals("", with("body", null).body);
    }

    @Test
    public void refusesAPushWithoutAChatAnAccountOrATitle() {
        for (String key : new String[] {"conv", "for", "title"}) {
            assertNull(key, with(key, null));
            assertNull(key, with(key, " "));
        }
        assertNull(with("conv", CONV + "/../x"));
        assertNull(with("for", "someone"));
    }
}

-- New conversations copied the business's automatic-replies switch when they opened, so a thread opened while it was
-- off stayed silent after the owner turned it on. Every staff hand-off writes status='paused' with auto_reply=false
-- and every resume writes status='active' with auto_reply=true, so an active thread holding false is only that copy:
-- clear it and let the thread follow the business switch.
update public.conversations set auto_reply = null where status = 'active' and auto_reply = false;

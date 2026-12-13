"use client";

/**
 * Settings → Raid alerts: a phone / browser notification when someone raids you
 * ("⚔️ Nirmal raided you!", at most 3 a day). Web push: the browser subscribes with
 * our public VAPID key, the subscription is saved in push_subscriptions, and the Edge
 * Function `verify-battle` sends the alert after each raid.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Panel, Title } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errMsg } from "@/lib/game/format";

const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

type State = "loading" | "unsupported" | "no-key" | "ios-install" | "blocked" | "off" | "on";

function keyBytes(b64u: string) {
  const s = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function RaidAlertsPanel() {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const check = useCallback(async () => {
    if (!VAPID) return setState("no-key");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      // iPhone: web push only works once the app is added to the Home Screen (iOS 16.4+)
      return setState(isIos() && !standalone() ? "ios-install" : "unsupported");
    }
    if (Notification.permission === "denied") return setState("blocked");
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    setState(sub ? "on" : "off");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void check();
  }, [check]);

  const turnOn = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "blocked" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) }));
      const j = sub.toJSON();
      const { error } = await supabaseBrowser().rpc("save_push_subscription", {
        p_endpoint: j.endpoint,
        p_p256dh: j.keys?.p256dh,
        p_auth: j.keys?.auth,
      });
      if (error) throw error;
      setState("on");
      setMsg("Raid alerts are on for this device.");
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await supabaseBrowser().rpc("delete_push_subscription", { p_endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setState("off");
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel>
      <Title>🔔 Raid alerts</Title>
      <p className="mt-1 text-sm text-slate-600">
        A notification when someone raids your village (&quot;⚔️ Nirmal raided you!&quot;), at most 3 a day. Tap it for the replay and Revenge.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {state === "on" && (
          <>
            <span className="font-bold text-green-700">✅ On for this device</span>
            <Button variant="ghost" disabled={busy} onClick={turnOff}>Turn off</Button>
          </>
        )}
        {state === "off" && <Button disabled={busy} onClick={turnOn}>🔔 Turn on raid alerts</Button>}
        {state === "blocked" && (
          <span className="text-sm font-bold text-red-600">Notifications are blocked for this site. Allow them in the browser&apos;s site settings, then reload.</span>
        )}
        {state === "ios-install" && (
          <span className="text-sm font-bold text-slate-600">
            On iPhone: tap Share → <b>Add to Home Screen</b>, open Gang Clash from the Home Screen, then turn alerts on here (iOS 16.4 or newer).
          </span>
        )}
        {state === "unsupported" && <span className="text-sm font-bold text-slate-500">This browser can&apos;t show notifications.</span>}
        {state === "no-key" && <span className="text-sm font-bold text-slate-500">Raid alerts aren&apos;t set up yet (NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing). Ask Hemanshu.</span>}
        {state === "loading" && <span className="text-sm text-slate-400">…</span>}
      </div>
      {msg && <p className="mt-1 text-xs font-bold text-slate-500">{msg}</p>}
    </Panel>
  );
}

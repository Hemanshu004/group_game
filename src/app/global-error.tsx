"use client";

/** Last-resort error screen (when even the main layout fails). Plain styles only. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#3b9ad9", minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ background: "#fff", borderRadius: 24, padding: 24, maxWidth: 340, textAlign: "center", boxShadow: "0 10px 30px rgba(0,0,0,.25)" }}>
          <div style={{ fontSize: 48 }}>💥</div>
          <h1 style={{ margin: "8px 0 4px", fontSize: 24 }}>Gang Clash hit a snag</h1>
          <p style={{ color: "#64748b", fontWeight: 600 }}>Your village is safe on the server. Reload to carry on.</p>
          <button onClick={() => (reset ? reset() : location.reload())} style={{ marginTop: 12, border: 0, borderRadius: 16, padding: "10px 20px", background: "#22c55e", color: "#fff", fontSize: 18, fontWeight: 800 }}>
            🔄 Reload
          </button>
        </div>
      </body>
    </html>
  );
}

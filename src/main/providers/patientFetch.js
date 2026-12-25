// The account AI's server sends a space every few seconds while a long answer is
// being made, because some networks close a connection that stays silent for 50
// seconds. The answer has then already begun as "200 OK", so an error comes inside,
// with its number in "status". This turns it back into the reply that both SDKs know.
module.exports = async function patientFetch(url, init) {
  const r = await fetch(url, init);
  if (!r.ok || !init || String(init.method).toUpperCase() !== "POST") return r;
  const text = (await r.text()).trimStart();
  let status = r.status;
  if (text.startsWith('{"error"')) {
    try {
      status = Number(JSON.parse(text).status) || 502;
    } catch (e) {
      /* (not readable: the SDK says so) */
    }
  }
  return new Response(text, { status, headers: { "content-type": "application/json", ...(status >= 400 ? { "x-should-retry": "false" } : {}) } });
};

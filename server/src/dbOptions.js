// Connection settings shared by the server and the setup scripts.
//
// node-postgres lets a "?sslmode=..." in the URL override our own ssl setting, so when SSL is on
// we remove it from the URL and pass the ssl option ourselves.
// rejectUnauthorized:false = the connection is encrypted, but the host's certificate is not
// checked. Managed databases often use certificates Node does not know. If your host gives you a
// CA certificate, you can turn checking on by passing it as `ca` instead.

/** @param {string} databaseUrl  @param {boolean} useSsl */
export function pgOptions(databaseUrl, useSsl) {
  if (!useSsl) return { connectionString: databaseUrl };
  let connectionString = databaseUrl;
  try {
    const url = new URL(databaseUrl);
    url.searchParams.delete('sslmode');
    connectionString = url.toString();
  } catch {
    // Not a parsable URL: keep it as it is and let pg report the problem.
  }
  return { connectionString, ssl: { rejectUnauthorized: false } };
}

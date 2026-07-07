// Admin functions and code.

import { DEBUG, processView } from "./index.js";
import * as Store from "./store.js";
import { writeConfig, fetchGlobalConfig, fetchQueueConfig } from "./config.js";

const ADMIN_CSS = `<style>
:root{--brand:#CC1015;--bg:#f5f5f5;--card:#ffffff;--inset:#f0f0f0;--border:rgba(0,0,0,.1);--text:#111111;--muted:#555555;--dim:#888888}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--text);min-height:100vh;padding:2rem 1.25rem;-webkit-font-smoothing:antialiased}
.page{max-width:700px;margin:0 auto}
.subtitle{font-size:1.5rem;font-weight:700;color:var(--text);margin-bottom:2rem;letter-spacing:-.02em;line-height:1.2}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:2rem;margin-bottom:1.5rem;box-shadow:0 2px 12px rgba(0,0,0,.07)}
.card-title{font-size:.6875rem;font-weight:600;color:var(--dim);text-transform:uppercase;letter-spacing:.1em;margin-bottom:1.25rem}
.stat-box{background:var(--inset);border:1px solid var(--border);border-radius:14px;padding:1.5rem;display:flex;align-items:center;justify-content:space-between;margin-bottom:1.25rem}
.stat-lbl{font-size:.875rem;color:var(--muted)}
.stat-val{font-size:2.75rem;font-weight:800;letter-spacing:-.05em;color:var(--brand);line-height:1}
.admit-row{display:flex;gap:.75rem;align-items:center}
.field{margin-bottom:1rem}
.field label{font-size:.8125rem;color:var(--muted);display:block;margin-bottom:.35rem}
.field input[type=text],.field input[type=number],.field input[type=url],.field input[type=password],.field input[type=datetime-local]{width:100%;background:var(--inset);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:.5rem .75rem;font-size:.875rem;font-family:inherit}
.field input:focus{outline:none;border-color:var(--brand)}
.check-row{display:flex;align-items:center;gap:.75rem;padding:.5rem 0}
.check-row label{margin:0;color:var(--text);font-size:.875rem;cursor:pointer}
.check-row input[type=checkbox]{width:15px;height:15px;accent-color:var(--brand);cursor:pointer}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
.divider{height:1px;background:var(--border);margin:1.25rem 0}
.form-footer{display:flex;justify-content:flex-end;padding-top:.5rem}
.btn{background:var(--brand);border:none;color:#fff;border-radius:8px;padding:.625rem 1.375rem;font-size:.875rem;font-weight:600;font-family:inherit;cursor:pointer;transition:opacity .15s}
.btn:hover{opacity:.85}
.num-in{width:80px;background:var(--inset);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:.625rem .75rem;font-size:.9rem;font-family:inherit}
.num-in:focus{outline:none;border-color:var(--brand)}
.q-table{width:100%;border-collapse:collapse}
.q-table th{text-align:left;font-size:.6875rem;color:var(--dim);text-transform:uppercase;letter-spacing:.08em;padding:.5rem .75rem;border-bottom:1px solid var(--border)}
.q-table td{padding:.75rem;font-size:.875rem;border-bottom:1px solid rgba(0,0,0,.05)}
.q-table a{color:var(--brand);text-decoration:none;font-weight:500}
.q-table a:hover{text-decoration:underline}
.kv-row{display:flex;justify-content:space-between;padding:.5rem 0;border-bottom:1px solid var(--border);font-size:.8125rem;color:var(--muted)}
.kv-row:last-child{border-bottom:none}
.kv-row code{color:var(--text)}
.pg-footer{font-size:.6875rem;color:var(--dim);text-align:center;margin-top:1.5rem;letter-spacing:.02em}
@media(max-width:520px){.grid{grid-template-columns:1fr}.card{padding:1.5rem}}
</style>`;

const ADMIN_FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">`;

const ADMIN_CSP = "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'";

function adminHead(subtitle) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Scalable Waiting Room DEMO</title>
  ${ADMIN_FONTS}
  ${ADMIN_CSS}
</head>
<body>
<div class="page">
  <p class="subtitle">${subtitle}</p>`;
}

const ADMIN_FOOT = `</div>
<footer class="pg-footer">Powered by Fastly Compute</footer>
</body>
</html>`;

const ADMIN_HEADERS = {
    "Content-Type": "text/html",
    "Content-Security-Policy": ADMIN_CSP,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

// Handle an incoming request to an admin-related endpoint.
export async function handleAdminRequest(req, path, globalConfig, redis) {
    let newConfig = {};
    let configName = "globalConfig";
    let queueConfig = "";

    if (!globalConfig.adminPassword) {
        return new Response("Admin interface disabled: no password configured", { status: 503 });
    }

    const reqUrl = new URL(req.url);

    // This is not secure, replace it with something far more robust
    if (req.headers.get("Authorization") != `Basic ${btoa(`admin:${globalConfig.adminPassword}`)}`)
    {
        return new Response(null, {
            status: 401,
            headers: {
                "WWW-Authenticate": 'Basic realm="Global Queue Administration"',
                "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
            },
        });
    }

    if(reqUrl.searchParams.has("queue")) {
        let queue = reqUrl.searchParams.get("queue");

        queueConfig = await fetchQueueConfig(globalConfig, queue);
        if(!queueConfig) {
            if(DEBUG) console.log(`==> Admin: No queue found for [${queue}]`);
            return new Response("No queue found", { status: 404 });
        }
        configName = queueConfig.queue.queueName;
    }

    if(DEBUG) console.log(`==> Admin: Configure request for [${configName}]`);

    const contentType = req.headers.get("content-type");
    if(req.method === "POST" && contentType === "application/x-www-form-urlencoded") {
        const reqBody = await req.text();

        newConfig = {};
        if (reqBody) {
            reqBody.split('&').forEach(param => {
                const parts = param.split('=');
                const name = parts.shift().trim();
                const value = decodeURIComponent(parts.join('='));

                if(name == "adminPassword" && value == "") { 1; }
                else {
                    newConfig[`${name}`]=`${value}`;
                }
            });
        }

        let redirectPath = "";
        if(DEBUG) console.log(`==> Updating configuration for queue [${configName}]`);

        // Special handler: queue routing table (queueName + queuePath in globalConfig)
        if(newConfig.action === "updateQueues") {
            const queues = [];
            let i = 0;
            while(newConfig[`q${i}name`] !== undefined) {
                const name = newConfig[`q${i}name`];
                const path = newConfig[`q${i}path`] || "";
                const del  = newConfig[`q${i}del`] === "1";
                if(name && !del) queues.push({ queueName: name, queuePath: path });
                i++;
            }
            const newName = (newConfig.newQueueName || "").trim();
            const newPath = (newConfig.newQueuePath || "").trim();
            if(newName) {
                queues.push({ queueName: newName, queuePath: newPath });
                await writeConfig(newName, JSON.stringify({
                    queueName: newName, active: true, expires: "", geocodes: "",
                    refreshInterval: globalConfig.refreshInterval || 10,
                    cookieName: newName, cookieExpiry: globalConfig.cookieExpiry || 86400,
                    automatic: 0, automaticQuantity: 0,
                    redisUrl: "", redisToken: "", queuePage: "", adminPage: "",
                    privateKey: "", publicKey: ""
                }));
            }
            globalConfig.queues = queues;
            await writeConfig("globalConfig", JSON.stringify(globalConfig));
            return new Response(null, {
                status: 302,
                headers: { Location: `${globalConfig.adminPath}` },
            });
        }

        if(configName === "globalConfig") {
            await updateConfig("globalConfig", globalConfig, newConfig);
            globalConfig = await fetchGlobalConfig();
            redirectPath = globalConfig.adminPath;
        } else {
            await updateConfig(configName, queueConfig.queue, newConfig);
            queueConfig = await fetchQueueConfig(globalConfig, configName);
            redirectPath = `${globalConfig.adminPath}?queue=${queueConfig.queue.queueName}`;
        }

        return new Response(null, {
            status: 302,
            headers: { Location: `${redirectPath}` },
        });
    } else {
        if(req.method === "GET") {
            if(reqUrl.searchParams.has("queue")) {

                redis = Store.getStore(queueConfig);

                if(reqUrl.searchParams.has("amt")) {
                    let amt = parseInt(reqUrl.searchParams.get("amt"), 10);
                    if (isNaN(amt) || amt < 0 || amt > 99999) amt = 0;
                    if(amt) {
                        if(DEBUG)
                            console.log(`=> Admin allowed ${amt} users in for queue ${queueConfig.queue.queueName}`);
                        await Store.incrementQueueCursor(redis, queueConfig, amt || 1);
                        return new Response(null, {
                            status: 302,
                            headers: {
                                Location: `${globalConfig.adminPath}?queue=${queueConfig.queue.queueName}`,
                            },
                        });
                    }
                }

                let visitorsWaiting = (await Store.getQueueLength(redis, queueConfig)) - (await Store.getQueueCursor(redis, queueConfig));
                if (visitorsWaiting < 0) visitorsWaiting = 0;

                return new Response(
                    adminHead(`Scalable Waiting Room DEMO &mdash; Queue: ${queueConfig.queue.queueName}`) + `
  <a href="${globalConfig.adminPath}" style="display:inline-flex;align-items:center;gap:.375rem;font-size:.8125rem;color:var(--muted);text-decoration:none;margin-bottom:1.5rem">&larr; Back to global config</a>
  <div class="card">
    <div class="card-title">Queue Status</div>
    <div class="stat-box">
      <span class="stat-lbl">Visitors waiting</span>
      <span class="stat-val">${visitorsWaiting}</span>
    </div>
    <p style="font-size:.875rem;color:var(--muted);margin-bottom:1rem">Admit visitors through the queue:</p>
    <form method="get" class="admit-row">
      <input type="hidden" name="queue" value="${queueConfig.queue.queueName}"/>
      <input class="num-in" type="number" name="amt" value="1" min="1" max="99999"/>
      <button type="submit" class="btn">Let visitors in</button>
    </form>
  </div>

  <div class="card">
    <div class="card-title">Queue Configuration</div>
    <form method="POST">
    <div class="grid">
      <div class="field">
        <label>Queue Name</label>
        <input type="text" name="queueName" value="${queueConfig.queue.queueName}" pattern="[a-zA-Z0-9_-]">
      </div>
      <div class="field">
        <label>Queue Path (regex)</label>
        <input type="text" name="queuePath" value="${queueConfig.queue.queuePath || ''}" readonly style="opacity:.5;cursor:not-allowed">
        <span style="font-size:.75rem;color:var(--dim)">Managed from global Queue Routing</span>
      </div>
    </div>
    <div class="check-row">
      <input type="checkbox" name="active" id="q-active" ${queueConfig.queue.active?"checked":""} value="0">
      <label for="q-active">Queue is active</label>
    </div>
    <div class="divider"></div>
    <div class="grid">
      <div class="field">
        <label>Expiration Date/Time (GMT)</label>
        <input type="datetime-local" name="expires" value="${queueConfig.queue.expires}">
      </div>
      <div class="field">
        <label>Country Codes (blank = all)</label>
        <input type="text" name="geocodes" value="${queueConfig.queue.geocodes}">
      </div>
      <div class="field">
        <label>Page Refresh Interval (sec)</label>
        <input type="number" min="0" max="86400" name="refreshInterval" value="${queueConfig.queue.refreshInterval}">
      </div>
      <div class="field">
        <label>Cookie Expiry (sec)</label>
        <input type="number" min="0" max="31536000" name="cookieExpiry" value="${queueConfig.queue.cookieExpiry}">
      </div>
      <div class="field">
        <label>Cookie Name</label>
        <input type="text" name="cookieName" value="${queueConfig.queue.cookieName}">
      </div>
      <div class="field">
        <label>Auto-admit Period (sec)</label>
        <input type="number" min="0" name="automatic" value="${queueConfig.queue.automatic}">
      </div>
      <div class="field">
        <label>Auto-admit Quantity</label>
        <input type="number" min="0" name="automaticQuantity" value="${queueConfig.queue.automaticQuantity}">
      </div>
      <div class="field">
        <label>Queue Page KV Key</label>
        <input type="text" name="queuePage" value="${queueConfig.queue.queuePage}">
      </div>
    </div>
    <div class="divider"></div>
    <div class="field">
      <label>Redis URL</label>
      <input type="url" name="redisUrl" value="${queueConfig.queue.redisUrl}">
    </div>
    <div class="field">
      <label>Redis Token Secret Key</label>
      <input type="text" name="redisToken" value="${queueConfig.queue.redisToken}">
    </div>
    <div class="field">
      <label>Private Key Secret Store Key</label>
      <input type="text" name="privateKey" value="${queueConfig.queue.privateKey}">
    </div>
    <div class="field">
      <label>Public Key Secret Store Key</label>
      <input type="text" name="publicKey" value="${queueConfig.queue.publicKey}">
    </div>
    <div class="form-footer">
      <button type="submit" class="btn">Save Configuration</button>
    </div>
    </form>
  </div>` + ADMIN_FOOT,
                    { status: 200, headers: ADMIN_HEADERS }
                );
            } else {
                configName = "globalConfig";

                const queuesRows = globalConfig.queues.map((q, i) => {
                    const name = q.queueName || q[0];
                    const path = q.queuePath || q[1] || '';
                    return `<tr>
      <td><input type="hidden" name="q${i}name" value="${name}"><code style="font-size:.8125rem">${name}</code></td>
      <td style="padding:.375rem .75rem"><input type="text" name="q${i}path" value="${path}" style="width:100%;background:var(--inset);border:1px solid var(--border);border-radius:6px;color:var(--text);padding:.375rem .625rem;font-size:.8125rem;font-family:inherit"></td>
      <td style="white-space:nowrap">
        <label style="display:flex;align-items:center;gap:.5rem;font-size:.8125rem;color:var(--muted);cursor:pointer">
          <input type="checkbox" name="q${i}del" value="1" style="accent-color:var(--brand)"> Remove
        </label>
      </td>
      <td><a href="${globalConfig.adminPath}?queue=${name}" style="color:var(--brand);text-decoration:none;font-weight:500;font-size:.875rem">Manage &rarr;</a></td>
    </tr>`;
                }).join('');

                const adminBody = adminHead('Scalable Waiting Room DEMO &mdash; Global Configuration') + `
  <div class="card">
    <div class="card-title">Global Configuration</div>
    <form method="POST">
    <div class="check-row">
      <input type="checkbox" name="forceDebug" id="force-debug" ${globalConfig.forceDebug?"checked":""} value="true">
      <label for="force-debug">Force debug logging</label>
    </div>
    <div class="check-row">
      <input type="checkbox" name="active" id="g-active" ${globalConfig.active?"checked":""} value="true">
      <label for="g-active">Default queue state: active</label>
    </div>
    <div class="divider"></div>
    <div class="grid">
      <div class="field">
        <label>Admin Path</label>
        <input type="text" name="adminPath" value="${globalConfig.adminPath}">
      </div>
      <div class="field">
        <label>Admin Password</label>
        <input type="password" name="adminPassword" value="" placeholder="Leave blank to keep current" pattern="[0-9a-zA-Z]{4,32}">
      </div>
      <div class="field">
        <label>Page Refresh Interval (sec)</label>
        <input type="number" min="0" max="86400" name="refreshInterval" value="${globalConfig.refreshInterval}">
      </div>
      <div class="field">
        <label>Cookie Expiry (sec)</label>
        <input type="number" min="0" max="31536000" name="cookieExpiry" value="${globalConfig.cookieExpiry}">
      </div>
      <div class="field">
        <label>Cookie Name</label>
        <input type="text" name="cookieName" value="${globalConfig.cookieName}">
      </div>
      <div class="field">
        <label>Auto-admit Period (sec)</label>
        <input type="number" min="0" name="automatic" value="${globalConfig.automatic}">
      </div>
      <div class="field">
        <label>Auto-admit Quantity</label>
        <input type="number" min="0" name="automaticQuantity" value="${globalConfig.automaticQuantity}">
      </div>
      <div class="field">
        <label>Redis URL</label>
        <input type="url" name="redisUrl" value="${globalConfig.redisUrl}">
      </div>
    </div>
    <div class="form-footer">
      <button type="submit" class="btn">Save Changes</button>
    </div>
    </form>
  </div>

  <div class="card">
    <div class="card-title">Secret Store Keys (Default)</div>
    <div class="kv-row"><span>Redis token</span><code>global_redisToken</code></div>
    <div class="kv-row"><span>Private key</span><code>global_privateKey</code></div>
    <div class="kv-row"><span>Public key</span><code>global_publicKey</code></div>
  </div>

  <div class="card">
    <div class="card-title">Queue Routing</div>
    <form method="POST">
    <input type="hidden" name="action" value="updateQueues"/>
    <table class="q-table">
      <thead><tr><th>KV Key</th><th>URL Path (regex)</th><th></th><th></th></tr></thead>
      <tbody>${queuesRows}</tbody>
    </table>
    <div class="divider"></div>
    <p style="font-size:.8125rem;color:var(--muted);margin-bottom:1rem">Add a new queue:</p>
    <div class="grid">
      <div class="field">
        <label>KV Key (unique ID)</label>
        <input type="text" name="newQueueName" placeholder="e.g. checkout-queue">
      </div>
      <div class="field">
        <label>URL Path (regex)</label>
        <input type="text" name="newQueuePath" placeholder="e.g. ^/checkout">
      </div>
    </div>
    <div class="form-footer">
      <button type="submit" class="btn">Save Queue Routing</button>
    </div>
    </form>
  </div>` + ADMIN_FOOT;

                return new Response(adminBody, { status: 200, headers: ADMIN_HEADERS });
            }
        } else {
            return new Response("Bad method", { status: 405 });
        }
    }
}

async function updateConfig(configName, config, newConfig) {
    for( const conf in newConfig )
        config[conf] = newConfig[conf];

    if(!newConfig.forceDebug) config.forceDebug = false;
    if(!newConfig.active) config.active = false;

    await writeConfig(configName, JSON.stringify(config));
}

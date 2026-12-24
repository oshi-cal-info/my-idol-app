// ==== Firebase Cloud Messaging（バックグラウンド通知） ====
importScripts('https://www.gstatic.com/firebasejs/10.13.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.13.0/firebase-messaging-compat.js');

firebase.initializeApp({
    apiKey: "AIzaSyAAAwAdsciNyukTSzLvwTZ9P27_vs63k_g",
    authDomain: "oshi-cal-d3091.firebaseapp.com",
    projectId: "oshi-cal-d3091",
    storageBucket: "oshi-cal-d3091.firebasestorage.app",
    messagingSenderId: "896634384335",
    appId: "1:896634384335:web:8ebb3207a612fe0676acba"
});

const messaging = firebase.messaging();

// アプリが閉じている・バックグラウンドの時に届いた通知を表示する
// フェーズ5: 送信側が付けた data（eventId / type / url）を受け取り、
// 通知タップでそのイベントを開けるようにする。tagもイベント単位にする
// （同じイベントの変更通知が何枚も重ならないように）。
messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {};
    const title = (payload.notification && payload.notification.title) || data.title || '新しいライブ予定が追加されました🎫';
    const body = (payload.notification && payload.notification.body) || data.body || '';
    self.registration.showNotification(title, {
        body: body,
        icon: './icon-192.png',
        badge: './icon-192.png',
        // 締切通知だけ、タップするまで残す（プッシュ強化 2026-11-27）
        requireInteraction: data.type === 'deadline',
        tag: data.eventId ? 'oshi-cal-' + (data.type || 'event') + '-' + data.eventId : 'oshi-cal-new-event',
        data: { url: data.url || './index.html', eventId: data.eventId || '' }
    });
});

const CACHE_NAME = 'oshi-cal-v6'; // v6: 転送後の応答が控えに入った分を一掃（BUG #111 続）
// './index.html' はサーバが '/' へ転送するため控えに入れない（転送後の応答は遷移に使えない）
const CORE_ASSETS = ['./', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    // addAll は1件でも失敗すると全部入らないため、個別に控える（BUG #111）
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => Promise.allSettled(CORE_ASSETS.map((u) => cache.add(u))))
            .catch(() => {})
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        )
    );
    self.clients.claim();
});

// キャッシュしてよいのは自サイトの静的ファイルだけ（監査 M5）。
// 写真・Firestore・Google 等への通信（非公開写真を含む）は端末に残さない。
function swCacheable_(request) {
    try {
        const u = new URL(request.url);
        if (u.origin !== self.location.origin) return false;
        if (u.pathname.indexOf('/data/') === 0) return false; // 予定データはアプリ側が版管理する
        return u.pathname === '/' || /\.(?:html|js|css|png|jpg|jpeg|webp|svg|ico|json)$/.test(u.pathname);
    } catch (e) { return false; }
}

// オフライン時は簡易キャッシュから、通常はネットワークを優先
self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    if (!swCacheable_(event.request)) return; // 保存対象外は通常の通信として流す
    // 画面遷移（index 本体）は HTTP キャッシュを必ず再検証する（BUG #110:
    // 端末側の古い控えがそのまま返ると昔のビルドに見えるため）
    const isNav = event.request.mode === 'navigate';
    // 遷移リクエストは元のリクエストのまま取り直す（BUG #111 続）。
    // URL文字列で fetch すると転送（/index.html → /）を辿った応答が返り、
    // Chrome は転送後の応答を画面遷移に使えず ERR_FAILED になる。
    // 元のリクエストは転送をブラウザ側で処理する設定なので、そのまま返す。
    const netFetch = isNav
        ? fetch(event.request, { cache: 'no-cache' })
        : fetch(event.request);
    event.respondWith(
        netFetch
            .then((res) => {
                if (res && res.ok && !res.redirected) {
                    const resClone = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, resClone)).catch(() => {});
                }
                return res;
            })
            .catch(async () => {
                // 控えが無いまま undefined を返すと Chrome が ERR_FAILED を出す（BUG #111）。
                // 画面遷移は控え→再試行案内ページの順で必ず何か返す。
                const hit = await caches.match(event.request)
                    || (isNav ? await caches.match('./') : null);
                if (hit) {
                    // 転送後の応答が控えに残っていたら、転送の印を外して返す
                    return hit.redirected
                        ? new Response(hit.body, { status: hit.status, headers: hit.headers })
                        : hit;
                }
                if (isNav) {
                    return new Response(
                        '<!doctype html><html lang="ja"><meta charset="utf-8">' +
                        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
                        '<title>Oshi-Cal</title>' +
                        '<body style="font-family:sans-serif;text-align:center;padding:3rem 1rem">' +
                        '<p>通信が不安定で開けませんでした。</p>' +
                        '<p><button onclick="location.reload()" style="font-size:1rem;padding:.6rem 1.4rem">再読み込み</button></p>',
                        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
                    );
                }
                return new Response('', { status: 504 });
            })
    );
});

// アプリから postMessage で通知表示を依頼された時に処理
self.addEventListener('message', (event) => {
    if (event.origin && event.origin !== self.location.origin) return;
    if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
        const { title, body } = event.data;
        self.registration.showNotification(title, {
            body: body,
            icon: './icon-192.png',
            badge: './icon-192.png',
            tag: 'oshi-cal-new-event',
            data: { url: event.data.url || './index.html' }
        });
    }
});

// 通知タップでアプリを前面に（data.url があればそのイベントへ直接開く）
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    let targetUrl = (event.notification.data && event.notification.data.url) || './index.html';
    // 遷移先は自サイト内だけに限る（監査 L14）
    try {
        const u = new URL(targetUrl, self.location.href);
        targetUrl = (u.origin === self.location.origin) ? u.href : './index.html';
    } catch (e) { targetUrl = './index.html'; }
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if ('focus' in client) {
                    if ('navigate' in client) {
                        return client.navigate(targetUrl).then((c) => (c || client).focus()).catch(() => client.focus());
                    }
                    return client.focus();
                }
            }
            if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
        })
    );
});

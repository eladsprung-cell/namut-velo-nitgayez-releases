// Sends the push notifications the admin app asked for (Firestore pushRequests with status 'pending')
// to all players. Runs every ~10 minutes in GitHub Actions in the PUBLIC releases repo (free minutes):
// publish-update copies this file there as admin-job/admin-push.mjs with the workflow admin/releases-job/admin-push.yml.
// Needs env FIREBASE_SERVICE_ACCOUNT (JSON secret, added once by hand in the releases repo) and PUSH_TOPIC.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.log('::warning::Add the FIREBASE_SERVICE_ACCOUNT secret to this repo (Settings → Secrets and variables → Actions) to send admin notifications.');
  process.exit(0);
}
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();
const base = process.env.PUSH_TOPIC;
if (!base) throw new Error('Missing PUSH_TOPIC');

const pending = await db.collection('pushRequests').where('status', '==', 'pending').limit(10).get();
for (const doc of pending.docs) {
  const r = doc.data();
  try {
    const common = { data: { type: 'admin', id: doc.id }, android: { priority: 'high', notification: { tag: `admin-${doc.id}` } } };
    const ids = [];
    // Hebrew to everyone except English devices, English to "<topic>_en" (English falls back to the Hebrew text)
    if (r.titleHe || r.bodyHe) ids.push(await getMessaging().send({ ...common, condition: `'${base}' in topics && !('${base}_en' in topics)`, notification: { title: String(r.titleHe || ''), body: String(r.bodyHe || '') } }));
    const tEn = r.titleEn || r.titleHe, bEn = r.bodyEn || r.bodyHe;
    if (tEn || bEn) ids.push(await getMessaging().send({ ...common, topic: `${base}_en`, notification: { title: String(tEn || ''), body: String(bEn || '') } }));
    await doc.ref.update({ status: 'sent', sentAt: FieldValue.serverTimestamp(), messageIds: ids });
    console.log('✓ push sent', doc.id);
  } catch (e) {
    await doc.ref.update({ status: 'failed', error: String(e.message ?? e).slice(0, 300) });
    console.warn('! push failed', doc.id, e.message);
  }
}
console.log(`push requests handled: ${pending.size}`);

// Personal notifications: a friend reacted to my record (notify/{id}, written by the game) -> topic u_<uid>.
const personal = await db.collection('notify').where('sent', '==', false).limit(100).get();
for (const doc of personal.docs) {
  const r = doc.data();
  const to = String(r.to ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  try {
    if (to && r.kind === 'reaction') {
      const name = String(r.name ?? '').slice(0, 20) || '?';
      await getMessaging().send({
        topic: `u_${to}`,
        notification: { title: `${String(r.e ?? '🔥')} ${name} הגיב לשיא שלך!`, body: 'פתחו את המשחק כדי לראות את הפעילות של החברים' },
        data: { type: 'reaction', screen: 'friends' },
        android: { priority: 'high', notification: { tag: `react-${to}` } },
      });
    }
    await doc.ref.update({ sent: true });
  } catch (e) {
    await doc.ref.update({ sent: true, error: String(e.message ?? e).slice(0, 200) });
  }
}
console.log(`personal notifications handled: ${personal.size}`);

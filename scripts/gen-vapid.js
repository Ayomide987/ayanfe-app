#!/usr/bin/env node
// Generate a VAPID keypair for Ayanfe web push (RFC 8292).
// Run ONCE, paste the three lines into the deploy environment
// (Render > ayanfe-app > Environment). Rotating keys later invalidates
// every existing browser subscription, so keep the private key safe
// and do not regenerate casually. Nothing is written to disk here.
const { generateVapidKeys } = require('../lib/webpush');
const { publicKey, privateKey } = generateVapidKeys();
console.log('# Paste into Render env (ayanfe-app). Keep PRIVATE secret.');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:support@ayanfe.app');
console.log('# Then redeploy; /api/push/config should show webPushConfigured:true');

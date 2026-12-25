// Royal Dash Derby: the online part (Firebase). Sign-in (Google or an emailed link), the clubs, invites and joining.
// The game (index.html) talks to this through window.RDDNET, and hears back through 'rdd-net' events on window.
// Where it can't run (no network, or a site that isn't the game's own), RDDNET.state is 'off' and the game says so.
const V = '10.12.2', CDN = 'https://www.gstatic.com/firebasejs/' + V + '/';
const firebaseConfig = {
  apiKey: "AIzaSyDeteEo7p5CTKHpD3GXj1Y28TZGY1o1omw",
  authDomain: "royal-dash-derby.firebaseapp.com",
  projectId: "royal-dash-derby",
  storageBucket: "royal-dash-derby.firebasestorage.app",
  messagingSenderId: "640196594785",
  appId: "1:640196594785:web:7fa0454f6ef435e5f82e20"
};
/* (sign-in only works on the sites listed in the Firebase project: the live site, and localhost for testing) */
const HOME = 'https://royaldashderby.netlify.app/';
const OK_HOST = /(^|\.)royaldashderby\.netlify\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);
const N = window.RDDNET = Object.assign(window.RDDNET || {}, { state: 'loading', user: null, clubs: [], home: HOME, err: '' });
const tell = (what, extra) => { try{ window.dispatchEvent(new CustomEvent('rdd-net', { detail: Object.assign({ what }, extra || {}) })); }catch(e){} };

async function boot(){
  if(!OK_HOST){ N.state = 'off'; N.err = 'elsewhere'; tell('state'); return; }
  let A, F;
  try{ const [app, auth, fs] = await Promise.all([import(CDN + 'firebase-app.js'), import(CDN + 'firebase-auth.js'), import(CDN + 'firebase-firestore.js')]);
    A = auth; F = fs; N._app = app.initializeApp(firebaseConfig); }
  catch(e){ N.state = 'off'; N.err = 'load'; tell('state'); return; }
  const auth = A.getAuth(N._app), db = F.getFirestore(N._app);
  const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, onSnapshot, arrayUnion, arrayRemove, serverTimestamp, limit } = F;

  /* ---- SIGNING IN ---- */
  N.signInGoogle = async () => { const pv = new A.GoogleAuthProvider(); pv.setCustomParameters({ prompt: 'select_account' });
    try{ await A.signInWithPopup(auth, pv); }
    catch(e){ if(/popup-blocked|operation-not-supported|popup-closed-by-user|cancelled-popup/.test(e.code || '')){ if(/blocked|not-supported/.test(e.code)) return A.signInWithRedirect(auth, pv); return; } throw e; } };
  /* (an emailed link: tap it and you're in. The join code, if any, rides along so you land back on the invite) */
  N.sendEmailLink = async (email, join) => { const url = location.origin + location.pathname + (join ? '?join=' + encodeURIComponent(join) : '');
    await A.sendSignInLinkToEmail(auth, email, { url, handleCodeInApp: true }); try{ localStorage.setItem('rdd_email', email); }catch(e){} };
  N.signOut = () => A.signOut(auth);
  if(A.isSignInWithEmailLink(auth, location.href)){
    let email = ''; try{ email = localStorage.getItem('rdd_email') || ''; }catch(e){}
    if(!email) email = prompt('To finish signing in, type the email you used:') || '';
    if(email){ try{ await A.signInWithEmailLink(auth, email, location.href); try{ localStorage.removeItem('rdd_email'); }catch(e){} }
      catch(e){ N.err = 'link'; tell('error', { msg: 'That sign-in link didn’t work (it may be old or already used). Ask for a new one.' }); } }
    /* (the link's own codes off the address; any join code stays) */
    const j = new URLSearchParams(location.search).get('join'); history.replaceState(null, '', location.pathname + (j ? '?join=' + encodeURIComponent(j) : '') + location.hash);
  }
  try{ await A.getRedirectResult(auth); }catch(e){}

  /* ---- THE CLUBS ----
     clubs/{id}: name, race, days, field, limit, start, late, remind, owner (uid), ownerName, code, members [uids], banned [uids]
     clubs/{id}/members/{uid}: player, horse, ownName, gates, col, joined
     codes/{CODE}: club, owner (the invite code, so a code finds its club) */
  const clubRef = id => doc(db, 'clubs', id), memRef = (id, u) => doc(db, 'clubs', id, 'members', u);
  N.loadClubs = async () => { if(!N.user){ N.clubs = []; return []; }
    const qs = await getDocs(query(collection(db, 'clubs'), where('members', 'array-contains', N.user.uid)));
    N.clubs = qs.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.owner === N.user.uid) - (a.owner === N.user.uid) || String(a.name).localeCompare(b.name));
    /* (your own scores in each club: whether today's puzzle is done) */
    N.mine = {}; await Promise.all(N.clubs.map(async c => { try{ const s = await getDoc(memRef(c.id, N.user.uid)); N.mine[c.id] = s.exists() ? (s.data().scores || {}) : {}; }catch(e){ N.mine[c.id] = {}; } }));
    tell('clubs'); return N.clubs; };
  /* ALL CLUBS: every club, for the list to find one in */
  N.loadAll = async () => { const qs = await getDocs(query(collection(db, 'clubs'), limit(400))); N.all = qs.docs.map(d => Object.assign({ id: d.id }, d.data())); tell('all'); return N.all; };
  /* INVITES: clubs/{id}/invites/{email} (the club's invite list, for its players to see), and invites/{email__club} (so the
     person invited finds it when they sign in with that email). Signing in puts you in every club you were invited to */
  const lower = e => String(e || '').trim().toLowerCase();
  N.invite = async (club, email, byName) => { const e = lower(email), u = N.user.uid, at = serverTimestamp();
    await setDoc(doc(db, 'clubs', club.id, 'invites', e), { email: e, by: u, byName: byName || '', at, status: 'waiting' });
    await setDoc(doc(db, 'invites', e + '__' + club.id), { email: e, club: club.id, clubName: club.name || '', race: club.race || '', ownerName: club.ownerName || '', by: u, byName: byName || '', at }); };
  N.uninvite = async (clubId, email) => { const e = lower(email);
    try{ await deleteDoc(doc(db, 'invites', e + '__' + clubId)); }catch(x){}
    await deleteDoc(doc(db, 'clubs', clubId, 'invites', e)); };
  let stopInv = null;
  N.watchInvites = (clubId, cb) => { if(stopInv){ try{ stopInv(); }catch(e){} } stopInv = onSnapshot(collection(db, 'clubs', clubId, 'invites'), qs => cb(qs.docs.map(d => d.data())), () => cb(null)); };
  N.processInvites = async meFn => { if(!N.user || !N.user.email) return []; const e = lower(N.user.email), out = [];
    let qs; try{ qs = await getDocs(query(collection(db, 'invites'), where('email', '==', e))); }catch(x){ return out; }
    for(const d of qs.docs){ const v = d.data(); let ok = false, why = '';
      try{ const c = await N.getClub(v.club);
        if(!c) why = 'gone'; else if((c.members || []).includes(N.user.uid)) ok = true;
        else if((c.banned || []).includes(N.user.uid)) why = 'removed';
        else if(c.field === 'limit' && (c.members || []).length >= c.limit) why = 'full';
        else { await N.join(c, meFn()); ok = true; }
        if(ok){ try{ await updateDoc(doc(db, 'clubs', v.club, 'invites', e), { status: 'joined' }); }catch(x){} }
        if(ok || why === 'gone' || why === 'removed'){ try{ await deleteDoc(d.ref); }catch(x){} } }catch(x){ why = x.code || 'error'; }
      out.push(Object.assign({}, v, { ok, why })); }
    if(out.length) await N.loadClubs(); return out; };
  const newCode = async name => { const L = (String(name).replace(/[^A-Za-z]/g, '').toUpperCase() + 'RDD').slice(0, 3);
    for(let t = 0; t < 8; t++){ const c = L + '-' + String(Math.floor(1000 + Math.random() * 9000)); const s = await getDoc(doc(db, 'codes', c)); if(!s.exists()) return c; }
    return L + '-' + Date.now().toString().slice(-6); };
  N.createClub = async (c, me) => { const u = N.user.uid, id = doc(collection(db, 'clubs')).id, code = await newCode(c.name);
    await setDoc(doc(db, 'codes', code), { club: id, owner: u });
    await setDoc(clubRef(id), Object.assign({}, c, { owner: u, ownerName: me.player, code, members: [u], banned: [], created: serverTimestamp() }));
    await setDoc(memRef(id, u), Object.assign({}, me, { joined: serverTimestamp() }));
    await N.loadClubs(); return id; };
  N.updateClub = async (id, c) => { await updateDoc(clubRef(id), c); await N.loadClubs(); };
  N.getClub = async id => { const s = await getDoc(clubRef(id)); return s.exists() ? Object.assign({ id: s.id }, s.data()) : null; };
  N.clubByCode = async code => { const s = await getDoc(doc(db, 'codes', String(code).trim().toUpperCase())); if(!s.exists()) return null; return N.getClub(s.data().club); };
  /* (joining: your place in the club's list first, then your horse and jockey) */
  N.join = async (club, me) => { const u = N.user.uid;
    if(!(club.members || []).includes(u)) await updateDoc(clubRef(club.id), { members: arrayUnion(u) });
    await setDoc(memRef(club.id, u), Object.assign({}, me, { joined: serverTimestamp() }), { merge: true });
    await N.loadClubs(); };
  N.leave = async id => { const u = N.user.uid; await deleteDoc(memRef(id, u)); await updateDoc(clubRef(id), { members: arrayRemove(u) }); await N.loadClubs(); };
  N.removeMember = async (id, u) => { await updateDoc(clubRef(id), { members: arrayRemove(u), banned: arrayUnion(u) }); try{ await deleteDoc(memRef(id, u)); }catch(e){} };
  N.unban = async (id, u) => updateDoc(clubRef(id), { banned: arrayRemove(u) });
  /* (the club page: the club and its players, kept up to date while it's open) */
  let stop = [];
  N.watch = (id, cb) => { N.unwatch(); let club = null, mem = [];
    stop.push(onSnapshot(clubRef(id), s => { club = s.exists() ? Object.assign({ id: s.id }, s.data()) : null; cb(club, mem); }, () => cb(null, mem)));
    stop.push(onSnapshot(collection(db, 'clubs', id, 'members'), qs => { mem = qs.docs.map(d => Object.assign({ uid: d.id }, d.data())); if(club) cb(club, mem); }, () => {})); };
  N.getMembers = async id => (await getDocs(collection(db, 'clubs', id, 'members'))).docs.map(d => Object.assign({ uid: d.id }, d.data()));
  /* (your score for a day of the club's race: guesses 1 to 6, or 7 for a miss) */
  N.saveScore = async (id, day, score) => setDoc(memRef(id, N.user.uid), { scores: { [day]: score } }, { merge: true });
  N.unwatch = () => { stop.forEach(f => { try{ f(); }catch(e){} }); stop = []; };
  /* (your horse and jockey, in every club you're in: when you change them in My Stable) */
  N.saveMe = async me => { if(!N.user) return; for(const c of N.clubs){ try{ await setDoc(memRef(c.id, N.user.uid), me, { merge: true }); }catch(e){} } };

  A.onAuthStateChanged(auth, async u => {
    N.user = u ? { uid: u.uid, name: u.displayName || '', email: u.email || '' } : null; N.state = u ? 'in' : 'out';
    tell('state'); if(u){ try{ await N.loadClubs(); }catch(e){ N.err = 'clubs'; tell('error', { msg: 'Couldn’t load your clubs: ' + (e.code || e.message) }); } } else { N.clubs = []; tell('clubs'); } });
}
boot();

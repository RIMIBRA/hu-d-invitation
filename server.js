const express = require('express');
const cors    = require('cors');
const fs      = require('fs');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 4000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'hubiit2024';
const DB_FILE = path.join(__dirname, 'database.json');

// ── Base de données JSON ──────────────────────────────────
function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    const empty = { demandes: [], visites: 0, nextId: 1 };
    fs.writeFileSync(DB_FILE, JSON.stringify(empty, null, 2));
    return empty;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// Initialisation
if (!fs.existsSync(DB_FILE)) readDB();

// ── Middleware ────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Compteur de visites
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    const db = readDB();
    db.visites = (db.visites || 0) + 1;
    writeDB(db);
  }
  next();
});

// ── Auth Admin ────────────────────────────────────────────
const adminAuth = (req, res, next) => {
  const auth = req.headers['x-admin-password'];
  if (!auth || auth !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Mot de passe incorrect' });
  }
  next();
};

// ── Routes publiques ──────────────────────────────────────

// POST /api/contact
app.post('/api/contact', (req, res) => {
  const { prenom, nom, telephone, filiere, message } = req.body;

  if (!prenom || !nom || !telephone || !filiere || !message) {
    return res.status(400).json({ error: 'Tous les champs sont obligatoires.' });
  }
  if (telephone.replace(/\D/g, '').length < 8) {
    return res.status(400).json({ error: 'Numéro de téléphone invalide.' });
  }

  const db = readDB();
  const demande = {
    id:         db.nextId++,
    prenom:     prenom.trim(),
    nom:        nom.trim(),
    telephone:  telephone.trim(),
    filiere,
    message:    message.trim(),
    statut:     'nouveau',
    created_at: new Date().toISOString()
  };
  db.demandes.push(demande);
  writeDB(db);

  console.log(`✅ Nouvelle demande #${demande.id} — ${demande.prenom} ${demande.nom} (${demande.filiere})`);

  res.json({
    success: true,
    id: demande.id,
    message: 'Votre demande a été enregistrée. Un technologue vous contactera sous 48h.'
  });
});

// GET /api/stats — Statistiques publiques
app.get('/api/stats', (req, res) => {
  const db       = readDB();
  const demandes = db.demandes;
  const total    = demandes.length;
  const nouveau  = demandes.filter(d => d.statut === 'nouveau').length;
  const traite   = demandes.filter(d => d.statut === 'traité').length;
  const enCours  = demandes.filter(d => d.statut === 'en cours').length;

  // Filières
  const filiereMap = {};
  demandes.forEach(d => { filiereMap[d.filiere] = (filiereMap[d.filiere] || 0) + 1; });
  const filieres = Object.entries(filiereMap)
    .map(([filiere, count]) => ({ filiere, count }))
    .sort((a, b) => b.count - a.count);

  res.json({ total, nouveau, traite, enCours, filieres, visites: db.visites || 0 });
});

// ── Routes Admin (protégées) ──────────────────────────────

// POST /api/admin/login
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    res.json({ success: true, token: ADMIN_PASSWORD });
  } else {
    res.status(401).json({ error: 'Mot de passe incorrect' });
  }
});

// GET /api/admin/demandes
app.get('/api/admin/demandes', adminAuth, (req, res) => {
  const db = readDB();
  let demandes = [...db.demandes].reverse(); // Plus récents en premier

  const { statut, filiere } = req.query;
  if (statut)  demandes = demandes.filter(d => d.statut === statut);
  if (filiere) demandes = demandes.filter(d => d.filiere === filiere);

  res.json(demandes);
});

// PATCH /api/admin/demandes/:id
app.patch('/api/admin/demandes/:id', adminAuth, (req, res) => {
  const { statut } = req.body;
  const validStatuts = ['nouveau', 'en cours', 'traité', 'annulé'];
  if (!validStatuts.includes(statut)) {
    return res.status(400).json({ error: 'Statut invalide' });
  }
  const db  = readDB();
  const idx = db.demandes.findIndex(d => d.id === parseInt(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'Demande introuvable' });
  db.demandes[idx].statut = statut;
  writeDB(db);
  res.json({ success: true });
});

// DELETE /api/admin/demandes/:id
app.delete('/api/admin/demandes/:id', adminAuth, (req, res) => {
  const db = readDB();
  db.demandes = db.demandes.filter(d => d.id !== parseInt(req.params.id));
  writeDB(db);
  res.json({ success: true });
});

// GET /api/admin/stats-detail
app.get('/api/admin/stats-detail', adminAuth, (req, res) => {
  const db       = readDB();
  const demandes = db.demandes;

  // Par statut
  const statutMap = {};
  demandes.forEach(d => { statutMap[d.statut] = (statutMap[d.statut] || 0) + 1; });
  const parStatut = Object.entries(statutMap).map(([statut, count]) => ({ statut, count }));

  // Par filière
  const filiereMap = {};
  demandes.forEach(d => { filiereMap[d.filiere] = (filiereMap[d.filiere] || 0) + 1; });
  const parFiliere = Object.entries(filiereMap)
    .map(([filiere, count]) => ({ filiere, count }))
    .sort((a, b) => b.count - a.count);

  // Par jour (7 derniers jours)
  const jourMap = {};
  demandes.forEach(d => {
    const jour = d.created_at.split('T')[0];
    jourMap[jour] = (jourMap[jour] || 0) + 1;
  });
  const parJour = Object.entries(jourMap)
    .map(([jour, count]) => ({ jour, count }))
    .sort((a, b) => b.jour.localeCompare(a.jour))
    .slice(0, 30);

  res.json({ parStatut, parFiliere, parJour });
});

// ── Démarrage ─────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('║   🌾  Hub-IIT Burkina Faso — Serveur actif  ║');
  console.log('╚══════════════════════════════════════════════╝');
  console.log(`\n🌐 Site web     : http://localhost:${PORT}`);
  console.log(`📊 Tableau admin: http://localhost:${PORT}/admin.html`);
  console.log(`🔑 Mot de passe : ${ADMIN_PASSWORD}`);
  console.log(`💾 Base données : database.json\n`);
});

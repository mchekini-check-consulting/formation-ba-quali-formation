// Menu latéral rangé par sections (SCRUM-209, évolution du menu SCRUM-19) ; nouveau menu flottant
// (Prototype-menu-lateral) : `couleur` de la section (carré devant le titre, carré de l'icône des entrées).
// `lien` : page disponible ; `bientot` : entrée grisée « Bientôt », non cliquable (CA2) ; `ia` : présentation « Agent IA » ;
// `compteur` : nombre affiché à droite (formations, sessions en cours ; SCRUM-313 : questionnaires prêts et actions à décider
// de l'Agent IA) ; `gestionnaire` : réservée au gestionnaire (« Bientôt » pour les autres comptes).
// Maquettes L3 / M1 / O6 (13/12/2026) : `fond` et `encre` du carré d'icône, `pastille` du compteur (teintes de la maquette).
export const SECTIONS_MENU = [
  {
    titre: null,
    couleur: '#0F766E',
    fond: '#F0FDFA',
    encre: '#0F766E',
    entrees: [
      { code: 'tableau-de-bord', icone: 'tableau', titre: 'Tableau de bord', lien: '/tableau-de-bord' },
      { code: 'agent-ia', icone: 'etincelles', titre: 'Agent IA', lien: '/agent-ia', ia: true, compteur: 'agentIa', gestionnaire: true },
    ],
  },
  {
    titre: 'Formations',
    couleur: '#0F766E',
    fond: '#F0FDFA',
    encre: '#0F766E',
    pastille: '#CCFBF1',
    entrees: [
      { code: 'formations', icone: 'formations', titre: 'Formations', lien: '/formations', compteur: 'formations' },
      { code: 'sessions', icone: 'sessions', titre: 'Sessions', lien: '/sessions', compteur: 'sessions' },
    ],
  },
  {
    titre: 'Contacts',
    couleur: '#7C3AED',
    fond: '#F5F3FF',
    encre: '#6D28D9',
    entrees: [{ code: 'parties-prenantes', icone: 'apprenants', titre: 'Parties prenantes', lien: '/parties-prenantes' }],
  },
  {
    titre: 'Documents',
    couleur: '#2563EB',
    fond: '#EFF6FF',
    encre: '#1D4ED8',
    entrees: [{ code: 'modeles', icone: 'documents', titre: 'Bibliothèque', lien: '/bibliotheque' }], // SCRUM-210, renommé SCRUM-234
  },
  {
    titre: 'Qualité',
    couleur: '#059669',
    entrees: [{ code: 'qualiopi', icone: 'medaille', titre: 'Qualiopi', bientot: true }],
  },
  {
    titre: null,
    couleur: '#64748B',
    fond: '#F1F5F9',
    encre: '#475569',
    entrees: [
      { code: 'e-learning', icone: 'elearning', titre: 'E-learning', bientot: true },
      // SCRUM-294 : « Paramètres » passe dans le menu du profil (PAGES_PROFIL) ; la page ne change pas
    ],
  },
]

// Ancien bas du menu (« Besoin d'aide ? / Guides et tutoriels », retiré par la SCRUM-294) : son adresse « Bientôt
// disponible » reste reconnue
export const PAGE_AIDE = { code: 'aide', icone: 'quiz', titre: 'Besoin d’aide ?' }

// Toutes les entrées du menu, sans les sections
export const FONCTIONNALITES = SECTIONS_MENU.flatMap((s) => s.entrees)

// Pages du bas du menu et du menu du profil (SCRUM-19) ; `lien` : page disponible, sinon « Bientôt disponible »
export const PAGES_PROFIL = [
  { code: 'mon-profil', titre: 'Mon profil' },
  { code: 'parametres', icone: 'parametres', titre: 'Paramètres', lien: '/parametres' }, // SCRUM-248
]

export const lienBientot = (code) => `/bientot-disponible/${code}`

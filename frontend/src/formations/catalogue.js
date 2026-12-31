// Catalogue des 13 blocs Qualiopi et règles de complétude (repris de la maquette validée).
// Une formation côté front : { id, ref, title, duree, modalite, statut, pub, version, organisme, prepare,
//   created, maj, values: {réponses aux questions, modules: [séquences]}, others: [{titre, contenu}], sess: [sessions] }

export const FORMATEURS = ['Sarah Benali — Business Analyst senior', 'Thomas Martin — consultant en management', 'Nadia Haddad — formatrice bureautique', 'Karim Lefèvre — formateur SST']

// SCRUM-296 (RG2, RG4) : choix en cartes (v : valeur enregistrée, l : libellé, aide : phrase sous le libellé)
export const RECONNAISSANCES = [
  { v: 'ATTESTATION', l: 'Attestation de fin de formation', aide: 'Pas de certification : le stagiaire reçoit une attestation.' },
  { v: 'RNCP', l: 'Certification enregistrée au RNCP', aide: 'Titre ou diplôme (fiche RNCP).' },
  { v: 'RS', l: 'Certification au Répertoire spécifique (RS)', aide: 'Habilitation, compétence transversale…' },
  { v: 'BLOC', l: 'Bloc de compétences', aide: "Une partie d'une certification RNCP." },
  { v: 'CQP', l: 'Certificat de qualification professionnelle (CQP)', aide: 'Délivré par une branche professionnelle.' },
  { v: 'AUTRE', l: 'Autre', aide: 'À préciser.' },
]
export const NATURE_DEFAUT = 'Action de formation'
const NATURES = [
  { v: NATURE_DEFAUT, l: NATURE_DEFAUT, aide: 'Le cas le plus courant.' },
  { v: 'Bilan de compétences', l: 'Bilan de compétences', aide: 'Analyser ses compétences et construire un projet.' },
  { v: "Validation des acquis de l'expérience (VAE)", l: "Validation des acquis de l'expérience (VAE)", aide: 'Obtenir une certification grâce à son expérience.' },
  { v: 'Action de formation par apprentissage', l: 'Action de formation par apprentissage', aide: "Formation d'un apprenti (CFA)." },
]
// RG3 : code de la fiche et certificateur pour une certification RNCP, RS ou un bloc de compétences
const certification = (v) => ['RNCP', 'RS', 'BLOC'].includes(v.reconnaissance)
const horsPresentiel = (v, f) => f.modalite !== 'Présentiel'

// RG07 : 13 blocs répartis en 3 parties (sec = index de la partie)
export const TILES = [
  { id: 'public', title: 'Public et prérequis', hint: "À qui s'adresse la formation, quel besoin elle résout et ce qu'il faut pour la suivre.", sec: 0, q: [
    { k: 'public', kind: 'chips', label: "À qui s'adresse la formation ?", options: ['Salariés', 'Managers', "Demandeurs d'emploi", 'Indépendants', 'Débutants', 'Tout public'] },
    { k: 'besoin', kind: 'area', label: 'Quel besoin professionnel la formation aide-t-elle à résoudre ?', ph: 'Ex. : managers nouvellement nommés qui doivent animer une équipe' },
    { k: 'prerequis', kind: 'area', label: 'Quels sont les prérequis ?', help: 'Écrivez « Aucun » s’il n’y en a pas.', ph: "Ex. : avoir suivi le niveau 1, ou 1 an d'expérience en encadrement" }] },
  { id: 'objectifs', title: 'Objectifs', hint: 'Ce que le stagiaire saura faire à la fin.', sec: 0, q: [
    // SCRUM-110 : objectifs ajoutés un par un (values.objectifs : liste de libellés ; l'ancien texte libre est encore lu)
    { k: 'objectifs', kind: 'objectifs', label: 'Objectifs pédagogiques' }] },
  { id: 'programme', title: 'Programme', hint: 'Le déroulé de la formation, séquence par séquence. Chaque séquence est reliée à un objectif.', sec: 0, wide: true, q: [
    { k: 'modules', kind: 'modules', label: 'Séquences du programme', help: 'Les champs marqués * sont obligatoires pour chaque séquence.' }] },
  { id: 'methodes', title: 'Méthodes et moyens', hint: 'Comment vous formez et avec quels outils.', sec: 0, q: [
    { k: 'methodes', kind: 'chips', label: 'Méthodes pédagogiques', options: ['Exposés', 'Démonstrations', 'Ateliers', 'Mises en situation', 'Études de cas', 'Classe inversée'] },
    { k: 'materiel', kind: 'chips', label: 'Moyens techniques', options: ['Salle équipée', 'Vidéoprojecteur', 'Logiciels', 'Classe virtuelle', 'Plateforme e-learning'] },
    { k: 'supports', kind: 'chips', label: 'Supports remis aux stagiaires', options: ['Support de cours', 'Fiches outils', 'Vidéos', 'Exercices corrigés', 'Bibliographie'] }] },
  { id: 'intervenants', title: 'Formateurs', hint: 'Qui anime la formation.', sec: 0, q: [
    { k: 'formateurs', kind: 'chips', label: 'Formateurs', help: 'Choisissez parmi vos formateurs.', options: FORMATEURS },
    // RG10 : visible seulement si la modalité n'est pas Présentiel
    { k: 'assistance_dist', kind: 'text', label: 'Assistance à distance : contact, horaires et délai de réponse', ph: 'Ex. : support@moncentre.fr, 9h–17h, réponse sous 24 h', showIf: (v, f) => f.modalite !== 'Présentiel' }] },
  { id: 'acces', title: 'Accès et inscription', hint: "Comment s'inscrire, dans quel délai, où, et qui contacter.", sec: 1, q: [
    { k: 'acces', kind: 'chips', label: "Comment s'inscrire ?", options: ['Inscription par le centre', 'Formulaire', 'Entretien préalable', 'Sur dossier', "Demande de l'employeur"] },
    { k: 'delai', kind: 'text', label: "Délai d'accès", help: 'Le temps entre la demande et le début de la formation.', ph: 'Ex. : 15 jours après la demande' },
    { k: 'lieu', kind: 'text', label: 'Lieu ou plateforme', ph: 'Ex. : 12 rue des Lilas, Lyon — ou Teams' },
    { k: 'contact', kind: 'text', label: 'Contact', help: 'Nom, e-mail et téléphone.', ph: 'Ex. : Camille Laurent — formation@moncentre.fr — 04 00 00 00 00' }] },
  { id: 'tarif', title: 'Tarif et financement', hint: 'Le prix et les financements possibles.', sec: 1, q: [
    { k: 'tarif', kind: 'money', label: 'Prix', ph: 'Ex. : 1 200' },
    { k: 'unite', kind: 'select', label: 'Le prix est…', options: ['Par apprenant', 'Par groupe', 'Par jour'] },
    { k: 'taxe', kind: 'select', label: 'Montant indiqué en…', options: ['HT', 'TTC'] },
    { k: 'financements', kind: 'chips', label: 'Financements possibles', help: 'Seulement ceux réellement mobilisables.', options: ['CPF', 'OPCO', 'France Travail', 'Entreprise', 'Personnel'] }] },
  { id: 'handicap', title: 'Accessibilité handicap', hint: 'Comment vous accueillez les personnes en situation de handicap.', sec: 1, q: [
    { k: 'ref_handicap', kind: 'select', label: 'Référent handicap', options: ['Yanis Morel', 'Camille Laurent'] },
    { k: 'amenagements', kind: 'chips', label: 'Adaptations possibles', options: ['Supports adaptés', 'Rythme aménagé', 'Formation à distance possible', 'Accompagnement individuel'] },
    { k: 'locaux', kind: 'area', label: 'Accessibilité des locaux et des outils', help: 'Précisez les limites éventuelles.', ph: 'Ex. : locaux PMR ; vidéos sous-titrées' }] },
  { id: 'positionnement', title: 'Évaluation avant la formation', hint: 'Comment vous évaluez le niveau et les besoins au départ.', sec: 2, q: [
    { k: 'positionnement', kind: 'chips', label: 'Comment évaluez-vous le niveau avant la formation ?', options: ['Questionnaire de positionnement', 'Entretien préalable', 'Test de niveau', 'Auto-évaluation', "Recueil des besoins avec l'entreprise"] }] },
  { id: 'evaluation', title: 'Évaluation des acquis', hint: 'Comment vous vérifiez que les objectifs sont atteints.', sec: 2, q: [
    { k: 'eval_pendant', kind: 'chips', label: 'Pendant la formation', options: ['Quiz', 'Exercices', 'Observations', 'Cas pratiques'] },
    { k: 'evaluation', kind: 'chips', label: 'En fin de formation', options: ['QCM', 'Mise en situation', 'Étude de cas', 'Évaluation orale', 'Projet'] },
    { k: 'criteres', kind: 'text', label: 'Critères de réussite', ph: 'Ex. : 70 % de bonnes réponses au QCM' }] },
  // SCRUM-296 : type de reconnaissance et nature de l'action (mêmes conditions que blocs.py) ; « encadre » : champs
  // regroupés sous les cartes ; « req » : astérisque ; « enregistrer » : bouton « Enregistrer » qui signale les manques
  { id: 'suivi', title: 'Reconnaissance et document remis', hint: "Ce que le stagiaire obtient à la fin, et le type d'action. Les champs * sont obligatoires.", sec: 2, enregistrer: true, q: [
    { k: 'reconnaissance', kind: 'cartes', req: true, label: 'Type de reconnaissance', help: 'Ce que le stagiaire obtient à la fin. Obligatoire pour Qualiopi depuis le 1er novembre 2026 (indicateur 1).', options: RECONNAISSANCES },
    { k: 'reconnaissance_code', kind: 'text', req: true, encadre: true, majuscules: true, label: 'Code de la fiche', ph: 'Ex. RNCP35123', phRS: 'Ex. RS5678', showIf: certification },
    { k: 'certificateur', kind: 'text', req: true, encadre: true, label: 'Certificateur', ph: 'Ex. Ministère du Travail', showIf: certification },
    { k: 'reconnaissance_autre', kind: 'text', req: true, encadre: true, label: 'Précisez', ph: "Ex. Certificat interne de l'organisme", showIf: (v) => v.reconnaissance === 'AUTRE' },
    { k: 'nature_action', kind: 'cartes', req: true, label: "Nature de l'action", help: "Catégorie de l'action prévue par le Code du travail.", mention: 'Article L6313-1 du Code du travail.', options: NATURES },
    // RG5 : comme l'assistance à distance, seulement si la modalité n'est pas Présentiel
    { k: 'part_distance', kind: 'text', req: true, label: 'Part à distance', help: (v, f) => `La formation est en « ${f.modalite} » : indiquez la part réalisée à distance.`, ph: 'Ex. 3 h sur 7 h, ou 40 %', showIf: horsPresentiel },
    { k: 'document', kind: 'select', label: 'Document remis en fin de formation', options: ['Attestation de réalisation', 'Certificat de réalisation'] }] },
  { id: 'satisfaction', title: 'Satisfaction', hint: "Comment vous recueillez l'avis des participants.", sec: 2, q: [
    { k: 'satisfaction', kind: 'chips', label: "Comment recueillez-vous l'avis ?", options: ['À chaud (fin de formation)', 'À froid (3 mois après)', "Auprès de l'entreprise", 'Auprès du formateur'] }] },
  // RG09 : les deux questions forment un groupe, une seule réponse suffit
  { id: 'resultats', title: 'Indicateurs de résultats', hint: 'Les résultats communiqués au public. Remplissez au moins une des deux réponses.', sec: 2, q: [
    { k: 'resultats_mesures', kind: 'area', group: 'res', label: 'Résultats déjà mesurés', help: 'Période, résultat, nombre de participants et méthode.', ph: 'Ex. : satisfaction 2025 — 4,6/5 — 38 répondants — questionnaire à chaud' },
    { k: 'resultats_plan', kind: 'area', group: 'res', label: 'Pas encore de données ? Comment seront-ils collectés ?', ph: 'Ex. : questionnaire à chaud dès la première session, publication après 3 sessions' }] },
]
export const SECTIONS = ['La formation', 'Accès et tarif', 'Évaluation et suivi']
export const MODALITES = ['Présentiel', 'Distanciel', 'Mixte']

// RG23 : statuts ; le libellé et la classe de la pastille
export const STATUS = { brouillon: ['Brouillon', 'st-brouillon'], incomplete: ['Incomplète selon Qualiopi', 'st-incomplete'], validee: ['Validée', 'st-validee'], archivee: ['Archivée', 'st-archivee'] }

export const filled = (v) => Array.isArray(v) ? v.some((x) => String(x ?? '').trim() !== '') : String(v ?? '').trim() !== ''

// RG18 : champs obligatoires d'une séquence (SCRUM-110, RG-110-6 : les objectifs ne le sont plus)
export const MOD_REQ = ['seq', 'contenu', 'duree', 'modalite', 'activites']
export const MOD_LBL = { seq: 'Titre de la séquence', duree: 'Durée', modalite: 'Modalité', contenu: 'Contenu abordé', activites: 'Méthodes et activités' }
export const modDone = (m) => MOD_REQ.every((k) => filled(m[k]))
export const SEQ_MODES = ['Présentiel', 'Distanciel synchrone (classe virtuelle)', 'Distanciel asynchrone (e-learning)']
export const SEQ_EVAL = ['Quiz', 'Exercice', 'Cas pratique', 'Mise en situation', 'Pas d’évaluation pour cette séquence']

// Les objectifs de la formation, dans l'ordre (SCRUM-110 : liste ; avant : texte, un par ligne ou séparés par « ; »)
export const objList = (v) => (Array.isArray(v.objectifs)
  ? v.objectifs.map((x) => String(x ?? '').trim()).filter(Boolean)
  : String(v.objectifs || '').split(/[\n;]/).map((x) => x.trim().replace(/\.$/, '')).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1)))

// ---- SCRUM-110 : objectifs reliés au programme ----

// RG-110-2 : lettre selon la position (A… Z, puis AA, AB…)
export function lettre(i) {
  let s = '', n = i + 1
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26) }
  return s
}
// RG-110-3 : majuscules et espaces en trop ignorés
const normal = (x) => String(x ?? '').trim().split(/\s+/).join(' ').toLowerCase()
export const memeObjectif = (a, b) => normal(a) === normal(b)
// RG-110-5 : verbes difficiles à évaluer (conseil, non bloquant)
export const VERBE_FLOU = /^(connaître|connaitre|comprendre|savoir)(\s|$)/i

// Positions des objectifs d'une séquence : m.objectifs (libellés cochés), sinon l'ancien « Objectif visé »
export function objectifsSequence(m, objs) {
  if (Array.isArray(m.objectifs)) return objs.map((o, i) => (m.objectifs.some((x) => memeObjectif(x, o)) ? i : -1)).filter((i) => i >= 0)
  const vise = String(m.objectif || '').trim().replace(/\.$/, '')
  const i = vise ? objs.findIndex((o) => memeObjectif(o, vise)) : -1
  return i >= 0 ? [i] : []
}
// Les séquences (numéros à partir de 1) qui travaillent l'objectif i
export const sequencesObjectif = (i, v) => (v.modules || []).map((m, j) => (objectifsSequence(m, objList(v)).includes(i) ? j + 1 : 0)).filter(Boolean)
// « 1 », « 1 et 3 », « 1, 2, 3 »
export const listeNumeros = (n) => (n.length > 2 ? n.join(', ') : n.join(' et '))

// RG-110-7 : contrôles du programme (même calcul que alertes() du backend, quali_formation/objectifs.py)
export function controlesObjectifs(v) {
  const objs = objList(v), liens = (v.modules || []).map((m) => objectifsSequence(m, objs))
  return {
    aucunObjectif: objs.length === 0,
    objectifsSansSequence: objs.map((_, i) => i).filter((i) => !liens.some((l) => l.includes(i))).map(lettre),
    sequencesSansObjectif: liens.map((l, j) => (l.length ? 0 : j + 1)).filter(Boolean),
  }
}
// SCRUM-310 (RG4) : la durée totale des séquences comparée à celle de la formation ; '' si elles sont égales (ou s'il
// n'y a rien à comparer). Même texte que ecart_duree() du backend.
export const dureeSequences = (v) => (v.modules || []).reduce((a, m) => a + num(m.duree), 0)
export function ecartDuree(v, dureeFormation) {
  const total = dureeSequences(v), duree = num(dureeFormation)
  if (!(v.modules || []).length || !duree || Math.abs(total - duree) < 0.01) return ''
  return `La durée des séquences (${fmt(total)} h) ne correspond pas à la durée de la formation (${fmt(duree)} h)`
}

// RG-110-8 : lignes de la pop-up « Valider » (comme le prototype et manques_validation() du backend) ;
// `cible` : le bloc à ouvrir pour corriger ; SCRUM-310 : la durée totale des séquences
export function manquesObjectifs(v, dureeFormation) {
  const c = controlesObjectifs(v), nbSeq = (v.modules || []).length, manques = []
  if (c.aucunObjectif) manques.push({ cible: 'objectifs', texte: 'Aucun objectif pédagogique saisi' })
  if (nbSeq) c.objectifsSansSequence.forEach((l) => manques.push({ cible: 'programme', texte: `L’objectif ${l} n’est travaillé dans aucune séquence` }))
  if (!c.aucunObjectif) c.sequencesSansObjectif.forEach((n) => manques.push({ cible: 'programme', texte: `La séquence ${n} n’est reliée à aucun objectif` }))
  const ecart = ecartDuree(v, dureeFormation)
  if (ecart) manques.push({ cible: 'programme', texte: ecart })
  return manques
}

// RG20 : modalité proposée pour une nouvelle séquence
export const modaliteSequence = (modaliteFormation) => modaliteFormation === 'Distanciel' ? SEQ_MODES[1] : SEQ_MODES[0]

export const visibleQs = (t, v, f) => t.q.filter((q) => !q.showIf || q.showIf(v, f || {}))

export function qFilled(q, v) {
  if (q.kind === 'modules') { const m = v.modules || []; return m.length > 0 && m.every(modDone) }
  if (q.kind === 'objectifs') return objList(v).length > 0 // RG-110-9 : au moins 1 objectif
  return filled(v[q.k])
}

// RG08 : un bloc est complet quand toutes ses questions visibles ont une réponse (RG09 pour les groupes)
export function tileDone(t, v, f) {
  const groups = {}
  for (const q of visibleQs(t, v, f).filter((x) => !x.optional)) {
    if (q.group) groups[q.group] = groups[q.group] || qFilled(q, v)
    else if (!qFilled(q, v)) return false
  }
  return Object.values(groups).every(Boolean)
}
export const missingTiles = (f) => TILES.filter((t) => !tileDone(t, f.values || {}, f))

// ---- SCRUM-296 : type de reconnaissance et nature de l'action ----
const SUIVI = TILES.find((t) => t.id === 'suivi')
// RG8 : détail de la pop-up « Valider » (même calcul que manques_reconnaissance() de blocs.py)
const MANQUES = {
  reconnaissance: 'Type de reconnaissance non renseigné', reconnaissance_code: 'Code de la fiche (RNCP / RS) non renseigné',
  certificateur: 'Certificateur non renseigné', reconnaissance_autre: 'Type de reconnaissance « Autre » à préciser',
  nature_action: "Nature de l'action non renseignée", part_distance: 'Part à distance non renseignée',
}
export const manquesReconnaissance = (v, f) => visibleQs(SUIVI, v, f).filter((q) => MANQUES[q.k] && !filled(v[q.k])).map((q) => MANQUES[q.k])
// RG3, RG5 : les réponses du bloc qui ne servent plus (choix ou modalité changés) sont vidées
export function nettoyerReconnaissance(v, f) {
  const caches = SUIVI.q.filter((q) => q.showIf && !q.showIf(v, f) && q.k in v)
  if (!caches.length) return v
  const propre = { ...v }
  caches.forEach((q) => delete propre[q.k])
  return propre
}
// RG10 : « Certification visée » (même texte que texte_reconnaissance() de documents_session.py)
export function texteReconnaissance(v) {
  const type = RECONNAISSANCES.find((r) => r.v === v.reconnaissance)
  if (!type) return ''
  if (type.v === 'AUTRE') return String(v.reconnaissance_autre || '').trim()
  if (!certification(v)) return type.l
  const code = String(v.reconnaissance_code || '').trim(), certificateur = String(v.certificateur || '').trim()
  return `${type.l}${code ? ` – ${code}` : ''}${certificateur ? `, certificateur : ${certificateur}` : ''}`
}
// RG6 : sous-titre de la tuile : le type choisi quand le bloc est complet
export const sousTitreReconnaissance = (v, f) => (tileDone(SUIVI, v, f) ? RECONNAISSANCES.find((r) => r.v === v.reconnaissance).l : 'À compléter')

// RG16 / RG26 : la formation a un programme dès qu'une séquence a un titre
export const hasProg = (f) => (f.values?.modules || []).some((m) => String(m.seq || '').trim())

// État affiché d'une formation sur sa carte (« apublier » = validée)
const ETAT_CARTE = { brouillon: 'brouillon', validee: 'apublier', archivee: 'archivee' }
export const life = (f) => ETAT_CARTE[f.statut] || 'incomplete'
// RG24 : seule une formation validée ou incomplète peut être publiée
export const isPub = (f) => f.pub === 'publiee' && (f.statut === 'validee' || f.statut === 'incomplete')

// État affiché sur la carte : libellé, icône, classe CSS et aide au survol
export const LC = {
  brouillon: { lab: 'Brouillon', ic: 'pen', cls: 'lc-draft', help: 'Enregistrée pour plus tard' },
  incomplete: { lab: 'Incomplète selon Qualiopi', ic: 'alert', cls: 'lc-inc', help: 'Des informations Qualiopi manquent' },
  apublier: { lab: 'Validée', ic: 'check', cls: 'lc-ready', help: 'Toutes les informations Qualiopi sont remplies' },
  publiee: { lab: 'Publiée', ic: 'globe', cls: 'lc-pub', help: 'Visible dans votre catalogue' },
  archivee: { lab: 'Archivée', ic: 'box', cls: 'lc-arch', help: 'Retirée de la liste principale : restaurez-la pour la modifier' },
}

// Utilitaires d'affichage
export const today = () => new Date().toISOString().slice(0, 10)
export const frDate = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}/${m}/${y}` : '' }
export const num = (x) => Number(String(x ?? '').replace(',', '.')) || 0
export const fmt = (n) => String(Math.round(n * 100) / 100).replace('.', ',')
export function one(x) {
  if (Array.isArray(x)) return x.filter((y) => String(y).trim())
  return String(x ?? '').trim() ? [String(x)] : []
}
export const money = (f) => { const v = f.values || {}; return v.tarif ? `${v.tarif} € ${one(v.taxe)[0] || ''}`.trim() : '' }
export const pluriel = (n, mot, motPluriel = `${mot}s`) => (n > 1 ? motPluriel : mot)

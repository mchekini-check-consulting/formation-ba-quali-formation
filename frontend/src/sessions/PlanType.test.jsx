import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { conseilleeDepassee } from './reglePlanType'

// SCRUM-202 « Créer le plan d'envoi à partir du plan type » (maquettes docs/maquettes/SCRUM-202/)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2027-01-18', date_fin: '2027-01-20', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 3, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const cat = (categorie, libelle, nombre) => ({ categorie, libelle, nombre })
const LIGNES = [
  { code: 'ANALYSE_BESOIN', nom: 'Analyse du besoin', attente: 'QUESTIONNAIRE', mode: 'AUTOMATIQUE', motif_blocage: '',
    categories: [cat('ENTREPRISE', 'Entreprises', 0), cat('APPRENANT', 'Apprenants', 3)], date_conseillee: '2026-11-18',
    heure_conseillee: '09:00', repere: 'J-30', depassee: true, date: '2026-12-07', heure: '09:00' },
  { code: 'DEVIS', nom: 'Devis', attente: 'DOCUMENT', mode: 'RAPPEL', motif_blocage: 'Aucune entreprise dans la session',
    categories: [cat('ENTREPRISE', 'Entreprises', 0)], date_conseillee: '2026-12-24', heure_conseillee: '09:00',
    repere: 'J-25', depassee: false, date: '2026-12-24', heure: '09:00' },
  { code: 'CONVOCATION', nom: 'Convocation', attente: 'DOCUMENT', mode: 'AUTOMATIQUE', motif_blocage: '',
    categories: [cat('APPRENANT', 'Apprenants', 3)], date_conseillee: '2027-01-11', heure_conseillee: '09:00',
    repere: 'J-7', depassee: false, date: '2027-01-11', heure: '09:00' },
]
const envoi = (id, code, nom, attente, date, extra = {}) => ({
  id, code_plan: code, nom_plan: nom, attente, date, heure: '09:00', mode: 'AUTOMATIQUE', statut: 'PROGRAMME', depart: null,
  echecs: 0, motif_blocage: '', categories_plan: 'APPRENANT', elements: [],
  destinataires: [{ categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 's@exemple.fr' }], ...extra,
})
const MODELES = { modeles: [{ type: 'CONVOCATION', nom: 'Convocation', statut: 'ORIGINE' }, { type: 'DEVIS', nom: 'Devis', statut: 'PERSONNALISE' }] }
const FORMULAIRES = { formulaires: [
  { id: 7, nom: 'Analyse du besoin', statut: 'ORIGINE', code_origine: 'ANALYSE' },
  { id: 8, nom: 'Mon analyse maison', statut: 'PUBLIE', code_origine: null },
] }
const ok = (json, status = 200) => ({ ok: true, status, json: async () => json })
const ko = (code, detail, status = 400) => ({ ok: false, status, json: async () => ({ code, detail }) })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function ouvrirFiche({ envois = [], creation = null, element = null, onglet = null } = {}) {
  let liste = envois
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const post = options.method === 'POST'
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/organisme/emails/etat/')) return ok({ adresse_renseignee: true, gestionnaire: true })
    if (url.endsWith('/sessions/5/plan/') && post) {
      if (creation) return creation()
      liste = JSON.parse(options.body).lignes.map((l, i) => envoi(i + 1, l.code, l.code, 'DOCUMENT', l.date))
      return ok({ envois: liste }, 201)
    }
    if (url.endsWith('/sessions/5/plan/')) return ok({ formation: 'Excel avancé', lignes: LIGNES })
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: liste })
    if (url.endsWith('/sessions/5/envois/fichiers/')) return ok({ id: 41, nom: 'devis-signe.pdf', format: 'pdf', taille: 10 }, 201)
    if (url.endsWith('/element')) return element ? element(url, JSON.parse(options.body)) : ok({})
    if (url.endsWith('/modeles/')) return ok(MODELES)
    if (url.includes('/formulaires/')) return ok(FORMULAIRES)
    return ok([])
  }))
  const entree = { pathname: '/sessions/5', state: onglet ? { onglet } : { choixPlan: envois.length === 0 } }
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [entree] })} />)
}
const fenetrePlan = () => screen.findByRole('dialog', { name: 'Quels envois voulez-vous garder ?' })
async function ouvrirPlanType(options) {
  ouvrirFiche(options)
  const choix = await screen.findByRole('dialog', { name: 'Comment voulez-vous préparer les envois de cette session ?' })
  fireEvent.click(within(choix).getByRole('button', { name: /Partir du plan type/ }))
  const plan = await fenetrePlan()
  await within(plan).findByRole('list', { name: 'Envois du plan type' })
  return plan
}
const ligne = (plan, nom) => within(plan).getByRole('checkbox', { name: `Garder ${nom}` }).closest('li')
const appelsPost = (fin) => fetch.mock.calls.filter(([u, o]) => u.endsWith(fin) && o?.method === 'POST')

describe('Fenêtre « Quels envois voulez-vous garder ? » (SCRUM-202)', () => {
  it('CA1 : tous les envois cochés avec leur date, leurs destinataires, compteurs ; « ‹ Retour » revient au choix (SCRUM-169 CA3)', async () => {
    const plan = await ouvrirPlanType()
    expect(within(plan).getByText('Plan type · Excel avancé')).toBeTruthy()
    expect(within(plan).getAllByRole('checkbox').every((c) => c.checked)).toBe(true)
    expect(within(plan).getByText('3 sur 3 sélectionnés ·')).toBeTruthy()
    expect(within(plan).getByText('3 documents à ajouter')).toBeTruthy()
    expect(within(plan).getByText(/1 date dépassée/)).toBeTruthy()
    expect(within(ligne(plan, 'Analyse du besoin')).getByText('Conseillée le 18/11')).toBeTruthy()
    expect(ligne(plan, 'Analyse du besoin').className).toContain('pt-ligne-depassee')
    expect(within(ligne(plan, 'Convocation')).getByText('J-7')).toBeTruthy()
    expect(within(ligne(plan, 'Convocation')).getByText('Apprenants (3)')).toBeTruthy()
    expect(within(ligne(plan, 'Devis')).getByText(/Bloquée · aucune entreprise dans la session/)).toBeTruthy()
    expect(within(ligne(plan, 'Devis')).getByText('Me le rappeler')).toBeTruthy()
    expect(within(plan).getByRole('button', { name: 'Créer 3 envois' })).toBeTruthy()
    fireEvent.click(within(plan).getByRole('button', { name: '‹ Retour' }))
    expect(await screen.findByRole('dialog', { name: 'Comment voulez-vous préparer les envois de cette session ?' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Quels envois voulez-vous garder ?' })).toBeNull()
  })

  it('Tout décocher / Tout cocher et cases : le bouton suit le nombre d’envois gardés', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: 'Tout décocher' }))
    expect(within(plan).getByRole('button', { name: 'Créer 0 envoi' }).disabled).toBe(true)
    expect(within(plan).getByText('0 document à ajouter')).toBeTruthy()
    fireEvent.click(within(plan).getByRole('checkbox', { name: 'Garder Convocation' }))
    expect(within(plan).getByRole('button', { name: 'Créer 1 envoi' }).disabled).toBe(false)
    expect(ligne(plan, 'Devis').className).toContain('pt-ligne-decochee')
    fireEvent.click(within(plan).getByRole('button', { name: 'Tout cocher' }))
    expect(within(plan).getByRole('button', { name: 'Créer 3 envois' })).toBeTruthy()
  })

  it('CA2 : « + Ajouter le document » -> « Choisir dans mes modèles » ; nom du fichier et croix pour le retirer', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: 'Ajouter le document : Convocation' }))
    const menu = within(plan).getByRole('menu', { name: 'Ajouter le document : Convocation' })
    expect(within(menu).getByText('ou glissez-déposez un fichier sur la ligne')).toBeTruthy()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Choisir dans mes modèles' }))
    const modeles = await screen.findByRole('dialog', { name: 'Choisir dans mes modèles' })
    expect(within(modeles).queryByRole('button', { name: /^Questionnaires/ })).toBeNull()
    fireEvent.click(within(modeles).getByRole('button', { name: /^Documents types/ })) // SCRUM-284 : dossier des documents types
    fireEvent.click(within(modeles).getByRole('checkbox', { name: /Devis/ }))
    fireEvent.click(within(modeles).getByRole('checkbox', { name: /Convocation/ })) // un seul choix : remplace Devis
    expect(within(modeles).getByRole('checkbox', { name: /Devis/ }).checked).toBe(false)
    fireEvent.click(within(modeles).getByRole('button', { name: 'Choisir' }))
    expect(await within(ligne(plan, 'Convocation')).findByText('Modèle de la Bibliothèque')).toBeTruthy()
    expect(within(plan).getByText('2 documents à ajouter')).toBeTruthy()
    fireEvent.click(within(plan).getByRole('button', { name: 'Retirer Convocation' }))
    expect(within(plan).getByRole('button', { name: 'Ajouter le document : Convocation' })).toBeTruthy()
  })

  it('CA2 : « Importer un fichier » et glisser-déposer un fichier sur la ligne ; fichier refusé : message', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: 'Ajouter le document : Devis' }))
    fireEvent.click(within(plan).getByRole('menuitem', { name: 'Importer un fichier' }))
    const pdf = new File(['%PDF'], 'devis-signe.pdf', { type: 'application/pdf' })
    fireEvent.change(within(plan).getByLabelText('Importer un fichier : Devis'), { target: { files: [pdf] } })
    expect(await within(ligne(plan, 'Devis')).findByText('devis-signe.pdf')).toBeTruthy()
    expect(within(ligne(plan, 'Devis')).getByText('Fichier importé')).toBeTruthy()
    // Glisser-déposer sur la ligne Convocation ; un fichier .exe est refusé
    const cible = ligne(plan, 'Convocation')
    const glisse = { dataTransfer: { types: ['Files'], files: [], dropEffect: '' } }
    // Le fichier entre sur la ligne puis sur un de ses éléments : la ligne accepte dès l'entrée et reste en évidence
    expect(fireEvent.dragEnter(cible, glisse)).toBe(false) // entrée acceptée (sinon le navigateur ouvre le fichier)
    expect(glisse.dataTransfer.dropEffect).toBe('copy')
    fireEvent.dragEnter(within(cible).getByText('Convocation'), glisse)
    fireEvent.dragLeave(cible, glisse)
    expect(cible.className).toContain('pt-survol')
    expect(fireEvent.dragOver(cible, glisse)).toBe(false)
    fireEvent.dragLeave(within(cible).getByText('Convocation'), glisse)
    expect(cible.className).not.toContain('pt-survol')
    fireEvent.dragEnter(cible, glisse)
    expect(cible.className).toContain('pt-survol')
    // Un texte glissé (pas un fichier) n'est pas concerné
    expect(fireEvent.dragEnter(ligne(plan, 'Devis'), { dataTransfer: { types: ['text/plain'] } })).toBe(true)
    // Ligne questionnaire : dépôt refusé, pas de mise en évidence
    const questionnaire = { dataTransfer: { types: ['Files'], files: [], dropEffect: '' } }
    fireEvent.dragEnter(ligne(plan, 'Analyse du besoin'), questionnaire)
    expect(questionnaire.dataTransfer.dropEffect).toBe('none')
    expect(ligne(plan, 'Analyse du besoin').className).not.toContain('pt-survol')
    fireEvent.drop(cible, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'virus.exe')] } })
    expect((await within(plan).findByRole('alert')).textContent).toContain('"virus.exe" : Format non accepté')
    fireEvent.drop(cible, { dataTransfer: { types: ['Files'], files: [pdf] } })
    expect(await within(ligne(plan, 'Convocation')).findByText('devis-signe.pdf')).toBeTruthy()
    // Pas de dépôt sur une ligne questionnaire
    fireEvent.drop(ligne(plan, 'Analyse du besoin'), { dataTransfer: { types: ['Files'], files: [pdf] } })
    expect(appelsPost('/envois/fichiers/')).toHaveLength(2)
    // Fichier glissé à côté d'une ligne : curseur « interdit », et pas ouvert par le navigateur s'il est lâché
    const ailleurs = { dataTransfer: { types: ['Files'], files: [pdf], dropEffect: '' } }
    expect(fireEvent.dragOver(within(plan).getByRole('heading', { name: 'Quels envois voulez-vous garder ?' }), ailleurs)).toBe(false)
    expect(ailleurs.dataTransfer.dropEffect).toBe('none')
    expect(fireEvent.drop(within(plan).getByRole('heading', { name: 'Quels envois voulez-vous garder ?' }), ailleurs)).toBe(false)
    expect(appelsPost('/envois/fichiers/')).toHaveLength(2)
  })

  it('CA3 : « + Choisir un questionnaire » : mes questionnaires et ceux d’origine, recherche, « Choisir ce questionnaire »', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: 'Choisir un questionnaire : Analyse du besoin' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Choisir un questionnaire' })
    expect(within(fenetre).getByText('Pour l’envoi « Analyse du besoin » · questionnaires de la Bibliothèque')).toBeTruthy()
    expect(within(fenetre).getByRole('region', { name: 'Mes questionnaires' }).textContent).toContain('Mon analyse maison')
    expect(within(fenetre).getByRole('region', { name: 'Questionnaires d’origine' }).textContent).toContain('Analyse du besoin')
    expect(within(fenetre).getByRole('button', { name: 'Choisir ce questionnaire' }).disabled).toBe(true)
    fireEvent.change(within(fenetre).getByLabelText('Rechercher un questionnaire'), { target: { value: 'zzz' } })
    expect(within(fenetre).getByText('Aucun questionnaire ne correspond.')).toBeTruthy()
    fireEvent.change(within(fenetre).getByLabelText('Rechercher un questionnaire'), { target: { value: 'maison' } })
    fireEvent.click(within(fenetre).getByRole('radio', { name: /Mon analyse maison/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Choisir ce questionnaire' }))
    expect(within(ligne(plan, 'Analyse du besoin')).getByText('Mon analyse maison')).toBeTruthy()
    expect(within(ligne(plan, 'Analyse du besoin')).getByText('Questionnaire du centre')).toBeTruthy()
    // Annuler ne choisit rien
    fireEvent.click(within(plan).getByRole('button', { name: 'Retirer Mon analyse maison' }))
    fireEvent.click(within(plan).getByRole('button', { name: 'Choisir un questionnaire : Analyse du besoin' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Choisir un questionnaire' })).getByRole('button', { name: 'Annuler' }))
    expect(within(plan).getByRole('button', { name: 'Choisir un questionnaire : Analyse du besoin' })).toBeTruthy()
  })

  it('CA8 : la date se change dans « Date d’envoi » : « Date choisie », date passée refusée, « Revenir à la date proposée »', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: /Changer la date de Convocation/ }))
    let fenetre = await screen.findByRole('dialog', { name: 'Date d’envoi · Convocation' })
    expect(within(fenetre).getByLabelText('Date d’envoi').value).toBe('2027-01-11')
    fireEvent.change(within(fenetre).getByLabelText('Date d’envoi'), { target: { value: '2026-12-01' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('La date et l’heure de l’envoi doivent être à venir.')
    fireEvent.change(within(fenetre).getByLabelText('Date d’envoi'), { target: { value: '2027-01-12' } })
    fireEvent.change(within(fenetre).getByLabelText('Heure d’envoi'), { target: { value: '14:00' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider' }))
    expect(within(ligne(plan, 'Convocation')).getByText('Date choisie')).toBeTruthy()
    expect(within(ligne(plan, 'Convocation')).getByText('12/01')).toBeTruthy()
    // Revenir à la date proposée
    fireEvent.click(within(plan).getByRole('button', { name: /Changer la date de Convocation/ }))
    fenetre = await screen.findByRole('dialog', { name: 'Date d’envoi · Convocation' })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Revenir à la date proposée' }))
    expect(within(fenetre).getByLabelText('Heure d’envoi').value).toBe('09:00')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider' }))
    expect(within(ligne(plan, 'Convocation')).getByText('J-7')).toBeTruthy()
    // Annuler ne change rien ; date conseillée dépassée rappelée
    fireEvent.click(within(plan).getByRole('button', { name: /Changer la date de Analyse du besoin/ }))
    fenetre = await screen.findByRole('dialog', { name: 'Date d’envoi · Analyse du besoin' })
    expect(within(fenetre).getByText(/Date conseillée : 18\/11 \(J-30\), déjà passée/)).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(within(ligne(plan, 'Analyse du besoin')).getByText('Conseillée le 18/11')).toBeTruthy()
  })

  it('CA9 : dates dépassées -> alerte ; Annuler y revient ; « Créer quand même » crée les envois cochés', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: 'Ajouter le document : Convocation' }))
    fireEvent.click(within(plan).getByRole('menuitem', { name: 'Choisir dans mes modèles' }))
    const modeles = await screen.findByRole('dialog', { name: 'Choisir dans mes modèles' })
    fireEvent.click(within(modeles).getByRole('button', { name: /^Documents types/ }))
    fireEvent.click(within(modeles).getByRole('checkbox', { name: /Convocation/ }))
    fireEvent.click(within(modeles).getByRole('button', { name: 'Choisir' }))
    fireEvent.click(within(plan).getByRole('checkbox', { name: 'Garder Devis' }))
    fireEvent.click(within(plan).getByRole('button', { name: 'Créer 2 envois' }))
    let alerte = await screen.findByRole('dialog', { name: '1 envoi a une date conseillée dépassée' })
    expect(within(alerte).getByText('Il partira demain, le 07/12 à 09:00. Pour choisir une autre date, cliquez sur Annuler puis sur la date de la ligne.')).toBeTruthy()
    expect(within(alerte).getByText('18/11').tagName).toBe('S')
    fireEvent.click(within(alerte).getByRole('button', { name: 'Annuler' }))
    expect(appelsPost('/plan/')).toHaveLength(0)
    fireEvent.click(within(plan).getByRole('button', { name: 'Créer 2 envois' }))
    alerte = await screen.findByRole('dialog', { name: '1 envoi a une date conseillée dépassée' })
    fireEvent.click(within(alerte).getByRole('button', { name: 'Créer quand même' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Quels envois voulez-vous garder ?' })).toBeNull())
    expect(JSON.parse(appelsPost('/plan/')[0][1].body)).toEqual({ lignes: [
      { code: 'ANALYSE_BESOIN', date: '2026-12-07', heure: '09:00', element: null },
      { code: 'CONVOCATION', date: '2027-01-11', heure: '09:00', element: { type: 'DOCUMENT', reference: 'CONVOCATION' } },
    ] })
    expect((await screen.findByText('2 envois ont été créés à partir du plan type.'))).toBeTruthy()
    expect(screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true').textContent).toBe('Documents')
    expect(await screen.findByRole('heading', { name: /Envois programmés/ })).toBeTruthy()
  })

  it('CA10 : sans date dépassée, création directe ; erreur du serveur affichée dans la fenêtre', async () => {
    const plan = await ouvrirPlanType({ creation: () => ko('PLAN_DEJA_CREE', 'Cette session a déjà des envois.', 409) })
    fireEvent.click(within(plan).getByRole('checkbox', { name: 'Garder Analyse du besoin' }))
    expect(within(plan).queryByText(/date dépassée/)).toBeNull()
    fireEvent.click(within(plan).getByRole('button', { name: 'Créer 2 envois' }))
    expect((await within(plan).findByRole('alert')).textContent).toBe('Cette session a déjà des envois.')
    expect(screen.queryByRole('dialog', { name: /date conseillée dépassée/ })).toBeNull()
  })

  it('date dépassée changée à la main : plus d’alerte', async () => {
    const plan = await ouvrirPlanType()
    fireEvent.click(within(plan).getByRole('button', { name: /Changer la date de Analyse du besoin/ }))
    const fenetre = await screen.findByRole('dialog', { name: 'Date d’envoi · Analyse du besoin' })
    fireEvent.change(within(fenetre).getByLabelText('Date d’envoi'), { target: { value: '2026-12-10' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider' }))
    expect(within(plan).queryByText(/date dépassée/)).toBeNull()
    fireEvent.click(within(plan).getByRole('button', { name: 'Créer 3 envois' }))
    await waitFor(() => expect(appelsPost('/plan/')).toHaveLength(1))
  })

  it('plan type illisible : message d’erreur', async () => {
    ouvrirFiche()
    fetch.mockImplementation(async (url) => {
      if (url.endsWith('/sessions/5/')) return ok(EXCEL)
      if (url.endsWith('/plan/')) return ko('ERREUR', 'Erreur serveur', 500)
      return ok({ envois: [] })
    })
    fireEvent.click(within(await screen.findByRole('dialog', { name: /Comment voulez-vous/ })).getByRole('button', { name: /Partir du plan type/ }))
    const plan = await fenetrePlan()
    await waitFor(() => expect(within(plan).queryByText('Chargement du plan type…')).toBeNull())
    expect(within(plan).getByRole('button', { name: /Créer/ }).disabled).toBe(true)
    fireEvent.click(within(plan).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog', { name: 'Quels envois voulez-vous garder ?' })).toBeNull()
  })
})

describe('Envois du plan type dans la frise (SCRUM-202)', () => {
  const ENVOIS = [
    envoi(1, 'CONVOCATION', 'Convocation', 'DOCUMENT', '2027-01-11'),
    envoi(2, 'DEVIS', 'Devis', 'DOCUMENT', '2026-12-01', { motif_blocage: 'Aucune entreprise dans la session', categories_plan: 'ENTREPRISE', destinataires: [], mode: 'RAPPEL' }),
    envoi(3, 'SATISFACTION_CHAUD', 'Satisfaction à chaud', 'QUESTIONNAIRE', '2027-01-20'),
  ]
  const carte = (nom) => screen.getByText(nom, { selector: 'b, .te-nom' }).closest('li')

  it('CA5 : « Document à ajouter », bandeau, pas d’« Envoyer » ; envoi bloqué : son motif ; questionnaire à choisir dans les deux onglets', async () => {
    ouvrirFiche({ envois: ENVOIS, onglet: 'documents' })
    const bandeau = (await screen.findByText('2 envois attendent leur document')).closest('output')
    expect(bandeau.textContent).toContain('· ils ne partiront pas tant que le document n’est pas ajouté')
    expect(within(bandeau).getByRole('button', { name: 'Voir l’envoi' })).toBeTruthy()
    expect(within(carte('Convocation')).getByText('Document à ajouter')).toBeTruthy()
    expect(within(carte('Convocation')).queryByRole('button', { name: /^Envoyer/ })).toBeNull()
    expect(within(carte('Devis')).getByText('Aucune entreprise dans la session')).toBeTruthy()
    expect(carte('Devis').className).toContain('te-attenuee')
    expect(within(carte('Devis')).getByText('Entreprises (0)')).toBeTruthy()
    // SCRUM-284 : l'envoi qui attend son questionnaire n'est que dans l'onglet Questionnaires
    expect(screen.queryByText('Satisfaction à chaud', { selector: 'b, .te-nom' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Questionnaires' }))
    expect(await screen.findByText('1 envoi attend son questionnaire')).toBeTruthy()
    expect(screen.getByText('· il ne partira pas tant que le questionnaire n’est pas choisi')).toBeTruthy()
    expect(within(carte('Satisfaction à chaud')).getByText('Questionnaire à choisir')).toBeTruthy()
    expect(within(carte('Satisfaction à chaud')).getByRole('button', { name: 'Choisir un questionnaire : Satisfaction à chaud' })).toBeTruthy()
  })

  it('envoi reporté au lendemain 09:00 par l’application : « Date conseillée dépassée » sous la date de la carte', async () => {
    // KO local session 18 : la mention ne doit pas apparaître sur un envoi simplement après sa date conseillée
    // (Devis du 11/12, Convocation décalée par la SCRUM-198)
    const conseille = { date_conseillee: '2026-12-05', heure_conseillee: '09:00', date_choisie: false,
      elements: [{ type: 'DOCUMENT', reference: 'CONVENTION', nom: 'Convention' }] }
    ouvrirFiche({ envois: [
      envoi(4, 'CONVENTION', 'Convention', 'DOCUMENT', '2026-12-07', { ...conseille, reporte_lendemain: true }),
      envoi(5, 'DEVIS', 'Devis', 'DOCUMENT', '2026-12-11', { ...conseille, reporte_lendemain: false }),
    ], onglet: 'documents' })
    const mention = await screen.findByText('Date conseillée dépassée · conseillée le 05/12')
    expect(mention.closest('li').textContent).toContain('07/12/2026 à 09 h 00')
    expect(screen.getAllByText(/Date conseillée dépassée/)).toHaveLength(1) // pas sur le Devis
  })

  it('« Date conseillée dépassée » : seulement avec la marque du report, pas parti', () => {
    const reporte = envoi(4, 'CONVENTION', 'Convention', 'DOCUMENT', '2026-12-07',
      { date_conseillee: '2026-12-05', heure_conseillee: '09:00', reporte_lendemain: true })
    expect(conseilleeDepassee(reporte)).toBe('Date conseillée dépassée · conseillée le 05/12')
    expect(conseilleeDepassee({ ...reporte, reporte_lendemain: false })).toBeNull()
    expect(conseilleeDepassee({ ...reporte, statut: 'ENVOYE' })).toBeNull()
    expect(conseilleeDepassee({ ...reporte, date_conseillee: null })).toBeNull()
  })

  it('CA6 : « + Ajouter le document » sur la carte : le fichier est ajouté et l’envoi redevient normal', async () => {
    const complet = { ...ENVOIS[0], elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }] }
    ouvrirFiche({ envois: ENVOIS, onglet: 'documents', element: () => ok(complet) })
    await screen.findByText('2 envois attendent leur document')
    fireEvent.click(within(carte('Convocation')).getByRole('button', { name: 'Ajouter le document : Convocation' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Choisir dans mes modèles' }))
    const modeles = await screen.findByRole('dialog', { name: 'Choisir dans mes modèles' })
    fireEvent.click(within(modeles).getByRole('button', { name: /^Documents types/ }))
    fireEvent.click(within(modeles).getByRole('checkbox', { name: /Convocation/ }))
    fireEvent.click(within(modeles).getByRole('button', { name: 'Choisir' }))
    expect(await screen.findByText('1 envoi attend son document')).toBeTruthy()
    expect(JSON.parse(appelsPost('/envois/1/element')[0][1].body)).toEqual({ type: 'DOCUMENT', reference: 'CONVOCATION' })
    expect(screen.getByRole('button', { name: 'Envoyer l’envoi du 11/01/2027 à 09:00' })).toBeTruthy()
  })

  it('date passée à l’ajout : « Date d’envoi » préremplie demain 09:00 ; Annuler n’ajoute rien ; Valider envoie la date', async () => {
    const devis = { ...ENVOIS[1], date: '2026-12-08', elements: [{ type: 'FICHIER', reference: '41', nom: 'devis-signe.pdf' }] }
    ouvrirFiche({ envois: ENVOIS, onglet: 'documents', element: () => ok(devis) })
    await screen.findByText('2 envois attendent leur document')
    const importer = () => {
      fireEvent.click(within(carte('Devis')).getByRole('button', { name: 'Ajouter le document : Devis' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Importer un fichier' }))
      fireEvent.change(screen.getByLabelText('Importer un fichier : Devis'), { target: { files: [new File(['%PDF'], 'devis-signe.pdf')] } })
    }
    importer()
    let fenetre = await screen.findByRole('dialog', { name: 'Date d’envoi · Devis' })
    expect(within(fenetre).getByLabelText('Date d’envoi').value).toBe('2026-12-07')
    expect(within(fenetre).getByLabelText('Heure d’envoi').value).toBe('09:00')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(appelsPost('/element')).toHaveLength(0)
    expect(within(carte('Devis')).getByText('Document à ajouter')).toBeTruthy()
    importer()
    fenetre = await screen.findByRole('dialog', { name: 'Date d’envoi · Devis' })
    fireEvent.change(within(fenetre).getByLabelText('Date d’envoi'), { target: { value: '2026-12-08' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider' }))
    await waitFor(() => expect(appelsPost('/envois/2/element')).toHaveLength(1))
    expect(JSON.parse(appelsPost('/envois/2/element')[0][1].body)).toEqual({ type: 'FICHIER', reference: '41', date: '2026-12-08', heure: '09:00' })
    expect(await screen.findByRole('button', { name: 'devis-signe.pdf' })).toBeTruthy()
  })

  it('glisser-déposer un fichier sur la carte d’un envoi « Document à ajouter » ; date passée : « Date d’envoi » ; autres cartes : refusé', async () => {
    const convocation = { ...ENVOIS[0], elements: [{ type: 'FICHIER', reference: '41', nom: 'devis-signe.pdf' }] }
    ouvrirFiche({ envois: ENVOIS, onglet: 'documents', element: (url) => ok(url.includes('/envois/1/') ? convocation : { ...ENVOIS[1], elements: convocation.elements }) })
    await screen.findByText('2 envois attendent leur document')
    const pdf = new File(['%PDF'], 'devis-signe.pdf', { type: 'application/pdf' })
    const glisse = () => ({ dataTransfer: { types: ['Files'], files: [pdf], dropEffect: '' } })
    const carteConvocation = screen.getByRole('listitem', { name: 'Envoi « Convocation »' })
    const survol = glisse()
    expect(fireEvent.dragEnter(carteConvocation, survol)).toBe(false)
    expect(survol.dataTransfer.dropEffect).toBe('copy')
    expect(carteConvocation.className).toContain('pt-survol')
    fireEvent.drop(carteConvocation, glisse())
    expect(await screen.findByText('1 envoi attend son document')).toBeTruthy()
    expect(JSON.parse(appelsPost('/envois/1/element')[0][1].body)).toEqual({ type: 'FICHIER', reference: '41' })
    // Fichier refusé : message, rien n'est envoyé
    fireEvent.drop(screen.getByRole('listitem', { name: 'Envoi « Devis »' }), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'outil.exe')] } })
    expect(await screen.findByText('"outil.exe" : Format non accepté. Utilisez un PDF, un Word ou une image.')).toBeTruthy()
    // Date du devis passée (01/12) : la petite fenêtre « Date d'envoi » s'ouvre avant l'ajout
    fireEvent.drop(screen.getByRole('listitem', { name: 'Envoi « Devis »' }), glisse())
    expect(await screen.findByRole('dialog', { name: 'Date d’envoi · Devis' })).toBeTruthy()
    // Carte complète : curseur « interdit », pas de mise en évidence
    const complete = glisse()
    fireEvent.dragEnter(screen.getByRole('listitem', { name: 'Envoi « Convocation »' }), complete)
    expect(complete.dataTransfer.dropEffect).toBe('none')
    expect(screen.getByRole('listitem', { name: 'Envoi « Convocation »' }).className).not.toContain('pt-survol')
  })

  it('refus du serveur à l’ajout : message affiché', async () => {
    ouvrirFiche({ envois: ENVOIS, onglet: 'questionnaires', element: () => ko('ELEMENT_INCOMPATIBLE', 'Cet envoi attend un questionnaire.') })
    fireEvent.click(await screen.findByRole('button', { name: 'Choisir un questionnaire : Satisfaction à chaud' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Choisir un questionnaire' })
    fireEvent.click(within(fenetre).getByRole('radio', { name: /Analyse du besoin/ }))
    await act(async () => { fireEvent.click(within(fenetre).getByRole('button', { name: 'Choisir ce questionnaire' })) })
    expect(await screen.findByText('Cet envoi attend un questionnaire.')).toBeTruthy()
  })
})

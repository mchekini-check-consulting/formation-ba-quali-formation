import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { detailFormateur, intervient, periodeIntervention } from './regleFiche'

// Maquette O6 : plus de bouton « Ajouter des formateurs » dans la fiche ; le panneau est gardé pour resservir ailleurs.
// Ces tests le vérifient toujours, avec l'option qui réaffiche le bouton.
vi.mock('./OngletFormateurs', async (importOriginal) => {
  const original = await importOriginal()
  return { ...original, OngletFormateurs: (props) => <original.OngletFormateurs {...props} ajoutPossible /> }
})

// SCRUM-180 « Gérer les formateurs de la session » : GET /sessions/5/, GET / POST /sessions/5/formateurs/,
// DELETE /sessions/5/formateurs/<id>/ et GET /formateurs/ simulés, compte connecté
const formateur = (id, prenom, nom, autres = {}) => ({
  id, prenom, nom, email: `${prenom.toLowerCase()}@exemple.fr`, entreprise: '', statut: '', nombre_sessions: 0,
  specialites: 'Formatrice bureautique', ...autres, // SCRUM-298 : titre renseigné
})
const NADIA = formateur(1, 'Nadia', 'Haddad', { statut: 'SALARIE' })
const PAUL = formateur(2, 'Paul', 'Durand', { statut: 'SOUS_TRAITANT', numero_nda: '11751234575' })
const LEA = formateur(3, 'Léa', 'Blanc')
const CHLOE = formateur(4, 'Chloé', 'Martin', { statut: 'SALARIE' })
const NOUVEAU = formateur(20, 'Zoé', 'Roux', { statut: 'SALARIE' })
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ affectes = [NADIA], unJour = false, ajoutRefuse = false, documentRefuse = false } = {}) {
  let actuels = affectes
  const fiche = () => ({
    id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: unJour ? '2026-12-03' : '2026-12-05',
    modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, formateurs: actuels, entreprises: [], nombre_apprenants: 3,
    nombre_formateurs: actuels.length, nombre_entreprises: 0, nombre_jours: unJour ? 1 : 3,
  })
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(fiche())
    if (url.endsWith('/sessions/5/formateurs/') && options.method === 'POST') {
      const ids = JSON.parse(options.body).formateurs
      if (ajoutRefuse) return ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404)
      actuels = [...actuels, ...[PAUL, LEA, CHLOE, NOUVEAU].filter((f) => ids.includes(f.id))]
      return ok({ formateurs: actuels }, 201)
    }
    const retrait = url.match(/\/sessions\/5\/formateurs\/(\d+)\/$/)
    if (retrait && options.method === 'DELETE') {
      actuels = actuels.filter((f) => f.id !== Number(retrait[1]))
      return ok({ formateurs: actuels })
    }
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: actuels })
    if (/\/formateurs\/20\/documents\/$/.test(url)) return documentRefuse ? ok({ detail: 'Refusé' }, 400) : ok({ id: 1 }, 201)
    if (url.endsWith('/formateurs/') && options.method === 'POST') return ok(NOUVEAU, 201) // « Nouveau formateur » (SCRUM-119)
    if (url.endsWith('/formateurs/')) return ok([LEA, PAUL, NADIA, CHLOE]) // formateurs du centre, triés par nom
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirOnglet(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
  fireEvent.click(screen.getByRole('tab', { name: /Formateurs/ }))
  await screen.findByRole('heading', { level: 2, name: /Formateurs/ })
  return fetchMock
}
const lignes = () => within(screen.getByRole('list', { name: 'Formateurs de la session' })).getAllByRole('listitem')
// Maquette H1 : plus de nombre dans l'onglet ; le bandeau (noms des formateurs) est relu après un ajout
const nombreOnglet = () => String(document.querySelectorAll('.fs-infos > li')[3].textContent.split(', ').length)
const ouvrirMenu = (nom) => fireEvent.click(screen.getByRole('button', { name: `Actions pour ${nom}` }))

describe('Onglet Formateurs de la fiche session (SCRUM-180)', () => {
  it('CA1 (maquette O6) : « • FORMATEURS », « Formateurs · 1 » ; liste sans en-têtes ; « 3 jours · du … au … »', async () => {
    await ouvrirOnglet()
    expect(document.querySelector('.ap-tete .fs-petit-titre').textContent).toBe('Formateurs')
    expect(screen.getByRole('heading', { level: 2, name: /Formateurs/ }).textContent).toBe('Formateurs · 1')
    expect(screen.queryByRole('table')).toBeNull()
    // SCRUM-264 : « Renvoyer le lien » et « Copier le lien » d'émargement sur la ligne (gardés, choix de la BA)
    expect(lignes().map((r) => r.textContent)).toEqual(['NHNadia Haddadnadia@exemple.frIntervient : 3 jours · du 03/12/2026 au 05/12/2026Renvoyer le lienCopier le lien'])
    expect(lignes()[0].querySelector('.ap-initiales').className).toMatch(/ap-deg\d/)
    const bouton = screen.getByRole('button', { name: 'Actions pour Nadia Haddad' })
    expect(bouton.getAttribute('aria-haspopup')).toBe('menu')
  })

  it('session d’un jour : « 1 jour » et « le 03/12/2026 »', async () => {
    await ouvrirOnglet({ unJour: true })
    expect(lignes()[0].textContent).toContain('1 jour · le 03/12/2026')
  })

  it('CA2 : ajout d’un formateur : il apparaît et le nombre de l’onglet est mis à jour', async () => {
    const fetchMock = await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: /Ajouter des formateurs/ }))
    const panneau = await screen.findByRole('dialog', { name: 'Ajouter des formateurs' })
    await within(panneau).findAllByRole('checkbox')
    fireEvent.change(within(panneau).getByRole('searchbox'), { target: { value: 'durand' } })
    expect(within(panneau).getAllByRole('listitem').map((li) => li.querySelector('b').textContent)).toEqual(['Paul Durand'])
    fireEvent.click(within(panneau).getByRole('checkbox'))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Ajouter (1)' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const [, options] = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/sessions/5/formateurs/') && o?.method === 'POST')
    expect(JSON.parse(options.body)).toEqual({ formateurs: [2] })
    expect(lignes()).toHaveLength(2)
    await waitFor(() => expect(nombreOnglet()).toBe('2'))
    expect(screen.getByText('Nadia Haddad, Paul Durand')).toBeTruthy()
  })

  it('aucun résultat ; tous les formateurs déjà affectés', async () => {
    await ouvrirOnglet({ affectes: [NADIA, PAUL, LEA, CHLOE] })
    fireEvent.click(screen.getByRole('button', { name: /Ajouter des formateurs/ }))
    const panneau = await screen.findByRole('dialog', { name: 'Ajouter des formateurs' })
    expect(await within(panneau).findByText('Tous les formateurs du centre interviennent déjà sur cette session.')).toBeTruthy()
    expect(within(panneau).getByRole('button', { name: 'Ajouter' }).disabled).toBe(true)
  })

  it('retrait confirmé : le formateur disparaît', async () => {
    const fetchMock = await ouvrirOnglet({ affectes: [NADIA, PAUL] })
    ouvrirMenu('Paul Durand')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer de la session' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Retirer Paul Durand de la session ?' })).getByRole('button', { name: 'Retirer' }))
    await waitFor(() => expect(lignes()).toHaveLength(1))
    expect(fetchMock.mock.calls.find(([, o]) => o?.method === 'DELETE')[0]).toMatch(/\/sessions\/5\/formateurs\/2\/$/)
  })

  it('CA3 : un seul formateur : un message empêche de le retirer', async () => {
    const fetchMock = await ouvrirOnglet()
    ouvrirMenu('Nadia Haddad')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer de la session' }))
    expect(screen.getByRole('alert').textContent)
      .toBe('Impossible de retirer le dernier formateur : une session doit garder au moins un formateur.')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false)
  })
})

async function ouvrirPanneau(options) {
  const fetchMock = await ouvrirOnglet(options)
  fireEvent.click(screen.getByRole('button', { name: /Ajouter des formateurs/ }))
  const panneau = await screen.findByRole('dialog', { name: 'Ajouter des formateurs' })
  await within(panneau).findAllByRole('checkbox')
  return { fetchMock, panneau }
}
const nomsPanneau = (panneau) => within(panneau).getAllByRole('listitem').map((li) => li.querySelector('b')?.textContent)
const cocher = (panneau, nom) => fireEvent.click(within(within(panneau).getByText(nom).closest('li')).getByRole('checkbox'))
const rechercher = (panneau, texte) =>
  fireEvent.change(within(panneau).getByRole('searchbox', { name: 'Rechercher un formateur' }), { target: { value: texte } })
const fichier = (nom) => new File(['x'], nom)

describe('Panneau « Ajouter des formateurs » (SCRUM-180, maquettes 02 à 04)', () => {
  it('liste à l’ouverture : formateurs du centre non affectés, triés par nom, « Statut · e-mail » et NDA', async () => {
    const { panneau } = await ouvrirPanneau()
    expect(within(panneau).getByText('Excel avancé · du 03/12 au 05/12/2026')).toBeTruthy()
    expect(nomsPanneau(panneau)).toEqual(['Léa Blanc', 'Paul Durand', 'Chloé Martin'])
    expect(within(panneau).getByText('léa@exemple.fr')).toBeTruthy()
    expect(within(panneau).getByText('Sous-traitant · NDA 11 75 12345 75 · paul@exemple.fr')).toBeTruthy()
    expect(within(panneau).getByText('Salarié · chloé@exemple.fr')).toBeTruthy()
    expect(within(panneau).getByText('0 sélectionné')).toBeTruthy()
    expect(within(panneau).getByText('Un formateur absent de la liste ?')).toBeTruthy()
    expect(within(panneau).getByRole('button', { name: '+ Créer un formateur' })).toBeTruthy()
  })

  it('filtre sans appel serveur, sans accents ni casse, sur le prénom, le nom et le statut ; croix ; aucun résultat', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    const appels = fetchMock.mock.calls.length
    rechercher(panneau, 'CHLOE')
    expect(nomsPanneau(panneau)).toEqual(['Chloé Martin'])
    rechercher(panneau, 'sous')
    expect(nomsPanneau(panneau)).toEqual(['Paul Durand'])
    rechercher(panneau, 'salarie')
    expect(nomsPanneau(panneau)).toEqual(['Chloé Martin'])
    rechercher(panneau, 'exemple')
    expect(within(panneau).getByText('Aucun formateur ne correspond à « exemple ».')).toBeTruthy()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Effacer la recherche' }))
    expect(nomsPanneau(panneau)).toHaveLength(3)
    expect(fetchMock.mock.calls.length).toBe(appels)
  })

  it('les cases cochées le restent quand la recherche change ; « Ajouter (2) »', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    rechercher(panneau, 'sous')
    cocher(panneau, 'Paul Durand')
    rechercher(panneau, 'blanc')
    cocher(panneau, 'Léa Blanc')
    rechercher(panneau, '')
    expect(within(panneau).getAllByRole('checkbox').filter((c) => c.checked)).toHaveLength(2)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Ajouter (2)' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const [, options] = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/sessions/5/formateurs/') && o?.method === 'POST')
    expect(JSON.parse(options.body)).toEqual({ formateurs: [2, 3] })
    expect(lignes()).toHaveLength(3)
  })

  async function creerZoe(options, fichiers = []) {
    const ouvert = await ouvrirPanneau(options)
    cocher(ouvert.panneau, 'Léa Blanc')
    fireEvent.click(within(ouvert.panneau).getByRole('button', { name: '+ Créer un formateur' }))
    const fenetre = screen.getByRole('dialog', { name: 'Créer un formateur' })
    const saisir = (label, valeur) => fireEvent.change(within(fenetre).getByLabelText(new RegExp(`^${label}`)), { target: { value: valeur } })
    saisir('Prénom', 'Zoé')
    saisir('Nom', 'Roux')
    saisir('E-mail', 'zoe@exemple.fr')
    saisir('Titre ou qualité', 'Consultante RH') // SCRUM-298
    if (fichiers.length) fireEvent.change(within(fenetre).getByLabelText('Importer un CV'), { target: { files: fichiers } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer et ajouter' }))
    return ouvert.fetchMock
  }

  it('« Créer un formateur » : formulaire de la SCRUM-119 présenté comme la maquette 04 ; « ‹ Retour à la liste » garde les cases', async () => {
    const { panneau } = await ouvrirPanneau()
    cocher(panneau, 'Paul Durand')
    fireEvent.click(within(panneau).getByRole('button', { name: '+ Créer un formateur' }))
    const fenetre = screen.getByRole('dialog', { name: 'Créer un formateur' })
    expect(within(fenetre).getByText('Il sera ajouté à la session « Excel avancé » après enregistrement')).toBeTruthy()
    for (const titre of ['Identité', 'Statut', 'Documents']) expect(within(fenetre).getByRole('heading', { name: titre })).toBeTruthy()
    expect(within(fenetre).getByLabelText('Importer un CV')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: '‹ Retour à la liste' }))
    const retour = await screen.findByRole('dialog', { name: 'Ajouter des formateurs' })
    expect(within(within(retour).getByText('Paul Durand').closest('li')).getByRole('checkbox').checked).toBe(true)
    fireEvent.click(within(retour).getByRole('button', { name: '+ Créer un formateur' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Créer un formateur' })).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('création sans document puis ajout : POST /formateurs/ puis POST /sessions/5/formateurs/, onglet et en-tête mis à jour', async () => {
    const fetchMock = await creerZoe()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const posts = fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST').map(([u]) => u.replace(/^.*\/api/, ''))
    expect(posts).toEqual([expect.stringMatching(/\/formateurs\/$/), expect.stringMatching(/\/sessions\/5\/formateurs\/$/)])
    const [, options] = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/sessions/5/formateurs/') && o?.method === 'POST')
    expect(JSON.parse(options.body)).toEqual({ formateurs: [20] })
    await waitFor(() => expect(lignes()).toHaveLength(2))
    await waitFor(() => expect(nombreOnglet()).toBe('2'))
    expect(screen.getByText('Nadia Haddad, Zoé Roux')).toBeTruthy()
  })

  it('création avec un CV puis ajout : le document est envoyé avant l’ajout à la session', async () => {
    const fetchMock = await creerZoe({}, [fichier('cv.pdf')])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const posts = fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST').map(([u]) => u.replace(/^.*\/api/, ''))
    expect(posts).toEqual([
      expect.stringMatching(/\/formateurs\/$/), expect.stringMatching(/\/formateurs\/20\/documents\/$/),
      expect.stringMatching(/\/sessions\/5\/formateurs\/$/),
    ])
    await waitFor(() => expect(lignes()).toHaveLength(2))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('document refusé : le formateur est créé et ajouté, et le message de la SCRUM-119 l’indique', async () => {
    await creerZoe({ documentRefuse: true }, [fichier('cv.pdf')])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('alert').textContent).toBe('Le formateur « Zoé Roux » a été créé, mais le fichier « cv.pdf » n’a pas été enregistré.')
    await waitFor(() => expect(lignes()).toHaveLength(2))
  })

  it('ajout refusé après la création : le formateur reste créé, retour à la liste avec un message', async () => {
    await creerZoe({ ajoutRefuse: true })
    const retour = await screen.findByRole('dialog', { name: 'Ajouter des formateurs' })
    expect(within(retour).getByRole('alert').textContent)
      .toBe('Le formateur « Zoé Roux » a été créé, mais n’a pas pu être ajouté à la session : Session introuvable')
    expect(within(retour).getByText('Zoé Roux')).toBeTruthy()
    expect(within(within(retour).getByText('Léa Blanc').closest('li')).getByRole('checkbox').checked).toBe(true)
    expect(lignes()).toHaveLength(1)
  })
})

describe('Textes de l’onglet Formateurs', () => {
  it('« Intervient » et ligne du panneau', () => {
    expect(intervient({ date_debut: '2026-12-30', date_fin: '2027-01-02', nombre_jours: 4 })).toEqual({ duree: '4 jours', dates: 'du 30/12 au 02/01/2027' })
    expect(detailFormateur(formateur(9, 'Eva', 'Roux'))).toBe('eva@exemple.fr')
    expect(detailFormateur(NADIA)).toBe('Salarié · nadia@exemple.fr')
    expect(detailFormateur(PAUL)).toBe('Sous-traitant · NDA 11 75 12345 75 · paul@exemple.fr')
    expect(detailFormateur({ ...PAUL, numero_nda: '' })).toBe('Sous-traitant · paul@exemple.fr')
  })
})

// Boutons de la ligne d'un formateur alignés (maquette Formateurs-boutons.png) : « Renvoyer le lien », « Copier le
// lien », un petit trait, puis « ⋯ », sur une ligne à droite ; icône seule sous 900 px
describe('Onglet Formateurs : boutons alignés', () => {
  const lire = (fichier) => readFileSync(resolve(process.cwd(), fichier), 'utf-8')
  const regle = (css, selecteur) => {
    const debut = css.indexOf(`\n${selecteur}{`)
    return debut < 0 ? '' : css.slice(css.indexOf('{', debut) + 1, css.indexOf('}', debut))
  }

  it('dans l’ordre : Renvoyer le lien, Copier le lien, le trait, « ⋯ » ; icônes ; noms lus', async () => {
    await ouvrirOnglet()
    const rangee = lignes()[0].lastElementChild
    expect(rangee.className).toBe('oa-actions-liens of-actions')
    expect([...rangee.children].map((e) => e.className)).toEqual(['em-lien-formateur', 'oa-separateur', 'oa-menu'])
    const [renvoyer, copier] = within(rangee).getAllByRole('button').slice(0, 2)
    expect([renvoyer.getAttribute('aria-label'), copier.getAttribute('aria-label')]).toEqual(['Renvoyer le lien par e-mail', 'Copier le lien'])
    expect([renvoyer.textContent, copier.textContent]).toEqual(['Renvoyer le lien', 'Copier le lien'])
    for (const b of [renvoyer, copier]) {
      expect(b.firstElementChild.tagName.toLowerCase()).toBe('svg')
      expect(b.firstElementChild.getAttribute('width')).toBe('15')
    }
    expect(screen.getByRole('button', { name: 'Actions pour Nadia Haddad' })).toBeTruthy()
  })

  it('styles : 44 px gardés pour les autres tableaux ; ligne à droite sans retour ; boutons de 34 px ; icône seule sous 900 px', () => {
    const sessions = lire('src/sessions/sessions.css')
    const emargement = lire('src/emargement/emargement.css')
    expect(regle(sessions, '.oa-col-actions')).toContain('width:44px')
    expect(regle(sessions, '.oa-col-actions--liens')).toBe('width:auto;white-space:nowrap;text-align:right')
    expect(regle(sessions, '.oa-actions-liens')).toBe('display:flex;align-items:center;justify-content:flex-end;gap:8px')
    expect(regle(sessions, '.oa-separateur')).toContain('width:1px;height:20px')
    expect(regle(emargement, '.em-lien-formateur')).toBe('display:inline-flex;gap:8px')
    const bouton = regle(emargement, '.em-lien-btn')
    for (const morceau of ['height:34px', 'border-radius:8px', 'font-size:calc(14 * var(--px-texte))', 'font-weight:600']) expect(bouton).toContain(morceau)
    expect(regle(emargement, '.em-lien-btn svg')).toContain('color:#0F766E')
    expect(emargement).toMatch(/@media \(max-width:900px\)\{\s*\.em-lien-btn\{width:34px;padding:0;justify-content:center\}\s*\.em-lien-texte\{position:absolute/)
  })
})

describe('Pastille « Intervient » (maquette O6)', () => {
  it('« 5 jours · du 07/12/2026 au 11/12/2026 », « 1 jour · le 07/12/2026 », « — » si une donnée manque', () => {
    expect(periodeIntervention({ date_debut: '2026-12-07', date_fin: '2026-12-11', nombre_jours: 5 })).toBe('5 jours · du 07/12/2026 au 11/12/2026')
    expect(periodeIntervention({ date_debut: '2026-12-07', date_fin: '2026-12-07', nombre_jours: 1 })).toBe('1 jour · le 07/12/2026')
    expect(periodeIntervention({ date_debut: '2026-12-07', date_fin: null, nombre_jours: 1 })).toBe('—')
  })
})

describe('Onglet Formateurs dans la fiche (maquette O6)', () => {
  it('plus de bouton « Ajouter des formateurs » (le panneau reste dans le code)', async () => {
    simulerBackend()
    const { OngletFormateurs } = await vi.importActual('./OngletFormateurs')
    const session = { id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', nombre_jours: 3 }
    render(<OngletFormateurs session={session} onModifie={() => {}} />)
    await screen.findByRole('heading', { level: 2, name: 'Formateurs · 1' })
    expect(screen.queryByRole('button', { name: /Ajouter des formateurs/ })).toBeNull()
  })
})

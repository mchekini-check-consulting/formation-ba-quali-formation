import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { elementsBibliotheque } from '../sessions/regleEnvoi'

// SCRUM-267 (PR 1) : modèle de la feuille d'émargement : haut de page du modèle, « Importer ▾ » (formation,
// ordinateur, retour au défaut), copies nommées dans la Bibliothèque, pas dans les documents de la session (RG-M35).
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const MODELE_ORIGINE = '<h1>FEUILLE D\'ÉMARGEMENT</h1><table><tbody><tr><th><p>Formation</p></th><td><p>{{formation_intitule}}</p></td></tr></tbody></table><div class="emtab"><p>{{emargement_tableau}}</p></div><p>Une feuille par demi-journée.</p>'
const feuille = (statut, autres = {}) => ({
  id: 4, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30',
  lieu: 'En salle · Lyon', formateur: 'Nadia Benali', remplacant: false, statut, attendus: 1, signes: 0,
  formation: 'Excel intermédiaire', date_libelle: '07/12/2026', session_id: 5,
  organisme: { nom: 'Centre', nda: '', adresse: 'Lyon' }, apprenants: [{ id: 1, nom: 'Paul Garnier', signature: null }],
  signature_formateur: null, modifications: [],
  modifiable: { apprenants: true, formateur: statut !== 'EN_COURS', modele: statut !== 'EN_COURS' },
  modele: { source: 'DEFAUT', nom: 'Feuille d’émargement (Documents types)' }, modeles_formation: [],
  presentation: { avant: '<h1>FEUILLE D\'ÉMARGEMENT</h1><table><tbody><tr><th>Formation</th><td>Excel intermédiaire</td></tr></tbody></table>',
    apres: '<p>Une feuille par demi-journée.</p>' },
  ...autres,
})
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend(depart = feuille('A_LANCER'), { importer } = {}) {
  let actuelle = depart
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/modele/import')) {
      if (importer) return importer()
      actuelle = { ...actuelle, modele: { source: 'IMPORT', nom: 'Ma feuille.docx' } }
      return ok({ ...actuelle, message: 'Modèle « Ma feuille.docx » utilisé pour les feuilles pas encore lancées de la session.',
        avertissements: ['Il manque le numéro de déclaration d’activité (NDA) : vérifiez votre modèle avant de l’utiliser.'] })
    }
    if (url.endsWith('/modele')) {
      const corps = JSON.parse(options.body)
      actuelle = { ...actuelle, modele: corps.source === 'DEFAUT' ? feuille('A_LANCER').modele : { source: 'FORMATION', nom: 'Feuille Lyon' } }
      return ok({ ...actuelle, message: 'Modèle choisi.', avertissements: [] })
    }
    if (url.endsWith('/sessions/5/emargement/4/')) return ok(actuelle)
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/modeles/emargement')) return ok({ type: 'EMARGEMENT', nom: 'Feuille d\'émargement', statut: 'ORIGINE', contenu: MODELE_ORIGINE, variables: [], signature: null })
    if (url.endsWith('/modeles/EMARGEMENT/formations')) return ok({ disponibles: [{ id: 3, intitule: 'Excel' }], deja_crees: [] })
    if (url.endsWith('/formations/3/modeles/')) return ok({ formation: { id: 3, intitule: 'Excel' }, modeles: [] })
    if (url.endsWith('/formations/3/documents/') && options.method === 'POST') {
      return ok({ id: 8, nom: JSON.parse(options.body).nom, origine: 'CREE', type: 'EMARGEMENT' }, 201)
    }
    if (url.endsWith('/modeles/')) return ok({ modeles: [{ type: 'EMARGEMENT', nom: 'Feuille d\'émargement', statut: 'ORIGINE', contenu: MODELE_ORIGINE, variables: [], signature: null }] })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const importer = () => screen.getByRole('button', { name: 'Importer ▾' })

describe('Feuille : haut de page du modèle et « Importer ▾ » (SCRUM-267)', () => {
  it('CA1 : le haut de page vient du modèle par défaut ; puis les tableaux, puis le bas du modèle', async () => {
    simulerBackend()
    afficher('/sessions/5/emargement/4')
    const haut = await screen.findByRole('article', { name: 'Haut de la feuille (modèle)' })
    expect(within(haut).getByRole('heading', { name: 'FEUILLE D\'ÉMARGEMENT' })).toBeTruthy()
    expect(within(haut).getByRole('cell', { name: 'Excel intermédiaire' })).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Bas de la feuille (modèle)' }).textContent).toBe('Une feuille par demi-journée.')
    expect(screen.getByRole('cell', { name: 'Paul Garnier', exact: true })).toBeTruthy()
  })

  it('CA2 : « Depuis la formation » grisé sans modèle ; CA6 : pas de « Revenir » avec le modèle par défaut', async () => {
    simulerBackend()
    afficher('/sessions/5/emargement/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Importer ▾' }))
    expect(screen.getByRole('menuitem', { name: /Depuis la formation/ }).disabled).toBe(true)
    expect(screen.getByRole('menuitem', { name: 'Depuis mon ordinateur' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /Revenir au modèle par défaut/ })).toBeNull()
  })

  it('CA2, CA5 : « Depuis la formation » liste les modèles avec leur date ; le choisir l’applique', async () => {
    const fetchMock = simulerBackend(feuille('A_LANCER', { modeles_formation: [{ id: 7, nom: 'Feuille Lyon', date_maj: '2026-12-02T10:00:00Z' }] }))
    afficher('/sessions/5/emargement/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Importer ▾' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Depuis la formation/ }))
    const choix = screen.getByRole('menuitem', { name: /Feuille Lyon/ })
    expect(choix.textContent).toContain('modifié le 02/12/2026')
    fireEvent.click(choix)
    await screen.findByText('Modèle choisi.')
    const appel = fetchMock.mock.calls.find(([u]) => u.endsWith('/modele'))
    expect(JSON.parse(appel[1].body)).toEqual({ source: 'FORMATION', modele: 7 })
    // CA6 : un autre modèle est utilisé : « Revenir au modèle par défaut » avec son nom
    fireEvent.click(importer())
    fireEvent.click(screen.getByRole('menuitem', { name: /Revenir au modèle par défaut/ }))
    await waitFor(() => expect(JSON.parse(fetchMock.mock.calls.filter(([u]) => u.endsWith('/modele')).at(-1)[1].body)).toEqual({ source: 'DEFAUT' }))
  })

  it('« Revenir au modèle par défaut » montre le nom du modèle actuel', async () => {
    simulerBackend(feuille('A_LANCER', { modele: { source: 'IMPORT', nom: 'Ma feuille.docx' } }))
    afficher('/sessions/5/emargement/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Importer ▾' }))
    expect(screen.getByRole('menuitem', { name: /Revenir au modèle par défaut/ }).textContent).toContain('modèle actuel : Ma feuille.docx')
  })

  it('CA4 : « Depuis mon ordinateur » envoie le .docx ; l’avertissement s’affiche', async () => {
    const fetchMock = simulerBackend()
    afficher('/sessions/5/emargement/4')
    await screen.findByRole('button', { name: 'Importer ▾' })
    const fichier = new File(['docx'], 'Ma feuille.docx')
    fireEvent.change(screen.getByLabelText('Fichier Word du modèle de feuille'), { target: { files: [fichier] } })
    expect(await screen.findByText(/Il manque le numéro de déclaration d’activité/)).toBeTruthy()
    const [, options] = fetchMock.mock.calls.find(([u]) => u.endsWith('/modele/import'))
    expect(options.body.get('fichier').name).toBe('Ma feuille.docx')
  })

  it('CA3 : fichier refusé par le serveur : message', async () => {
    simulerBackend(feuille('A_LANCER'), { importer: () => ok({ code: 'FORMAT_INVALIDE', detail: 'Seuls les fichiers Word (.docx) sont acceptés.' }, 400) })
    afficher('/sessions/5/emargement/4')
    await screen.findByRole('button', { name: 'Importer ▾' })
    fireEvent.change(screen.getByLabelText('Fichier Word du modèle de feuille'), { target: { files: [new File(['%PDF'], 'feuille.pdf')] } })
    expect((await screen.findByRole('alert')).textContent).toContain('Seuls les fichiers Word (.docx) sont acceptés.')
  })

  it('CA7 : pas de bouton « Importer » sur une feuille en cours', async () => {
    simulerBackend(feuille('EN_COURS'))
    afficher('/sessions/5/emargement/4')
    await screen.findByRole('article', { name: 'Haut de la feuille (modèle)' })
    expect(screen.queryByRole('button', { name: 'Importer ▾' })).toBeNull()
  })
})

describe('Copies de la feuille dans la Bibliothèque (SCRUM-267, RG-M23, RG-M30)', () => {
  it('« Dupliquer » demande un nom puis ouvre la copie, partie du modèle des Documents types ; « Enregistrer » la crée', async () => {
    const fetchMock = simulerBackend()
    const router = afficher('/bibliotheque/documents-types')
    const carte = await screen.findByRole('article', { name: 'Feuille d\'émargement' })
    fireEvent.click(within(carte).getByRole('button', { name: 'Dupliquer' }))
    const fenetre = await screen.findByRole('dialog', { name: /Dupliquer/ })
    await within(fenetre).findByLabelText('Formation')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer le modèle de la formation' }))
    expect(within(fenetre).getByText('Donnez un nom à ce modèle de feuille d’émargement.')).toBeTruthy()
    fireEvent.change(within(fenetre).getByLabelText('Nom de ce modèle de feuille'), { target: { value: 'Feuille Lyon' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer le modèle de la formation' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/3/documents/nouveau'))
    const editeur = await screen.findByRole('textbox', { name: 'Feuille Lyon' })
    expect(within(editeur).getByLabelText('Tableau d’émargement, rempli automatiquement à chaque demi-journée')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, o]) => u.endsWith('/formations/3/documents/') && o?.method === 'POST')).toBe(true))
    const [, options] = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/formations/3/documents/') && o?.method === 'POST')
    const corps = JSON.parse(options.body)
    expect({ type: corps.type, depart: corps.depart, modele: corps.modele, nom: corps.nom })
      .toEqual({ type: 'DOCUMENT', depart: 'BIBLIOTHEQUE', modele: 'EMARGEMENT', nom: 'Feuille Lyon' })
    expect(corps.contenu).toContain('{{emargement_tableau}}')
  })

  it('RG-M35 : la feuille n’est pas proposée dans les documents d’un envoi de la session', () => {
    const elements = elementsBibliotheque(
      [{ type: 'EMARGEMENT', nom: 'Feuille d\'émargement', statut: 'ORIGINE' }, { type: 'CONVOCATION', nom: 'Convocation', statut: 'ORIGINE' }],
      [], [{ id: 8, origine: 'CREE', type: 'EMARGEMENT', nom: 'Feuille Lyon' }, { id: 9, origine: 'CREE', type: null, nom: 'Charte' }])
    expect(elements.map((e) => e.nom)).toEqual(['Convocation', 'Charte'])
  })
})

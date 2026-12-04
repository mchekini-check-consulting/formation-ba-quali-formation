import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import {
  aCompleter, cochable, libelleBouton, messageEnvoye, note, resumeSignataires,
} from './signature/reglesEnvoi'
import { organismeSeul } from './signature/reglesSignature'

// SCRUM-262 « Envoyer un document pour signature depuis la Bibliothèque » : bouton du document ouvert, fenêtre
// (session, personnes, « Déjà envoyé », « Compléter », réglages), envoi et arrivée dans la Session (onglet Documents).
// API simulée : GET /modeles/<type>, GET /signatures/preparer, POST /signatures/, PUT /signatures/personnes/<clé>/
const BLOC = '<div class="sigz" data-signataires="entreprise,organisme" data-ordre="libre"><p class="sigz-h">x</p></div>'
const REGLAGE = { signataires: ['entreprise', 'organisme'], ordre: 'libre', verification: 'email', expiration_jours: 14, relance_jours: 3 }
const REGLAGES = { verification: 'email', expiration_jours: 14, relance_jours: 3 }
const SESSIONS = [
  { id: 5, formation: 'Management d’équipe', date_debut: '2027-01-12', date_fin: '2027-01-13' },
  { id: 6, formation: 'Excel avancé', date_debut: '2027-02-01', date_fin: '2027-02-01' },
]
const personne = (cle, nom, detail, autres = {}) => ({ cle, nom, detail, deja_envoye: false, manques: [], ...autres })
const CONVENTION = {
  document: { reference: 'CONVENTION', nom: 'Convention de formation' }, sessions: SESSIONS, session: 5,
  version: 'Personnalisé', famille: 'entreprises', signataires: ['entreprise', 'organisme'], ordre: 'libre',
  reglages: REGLAGES, organisme_seul: false, blocage: null,
  personnes: [
    personne('entreprise-1', 'Cobalt Industrie', '2 apprenants · envoyée à son signataire'),
    personne('entreprise-2', 'Delta Conseil', '1 apprenant', { deja_envoye: true }),
    personne('entreprise-3', 'Orion SA', '1 apprenant', { manques: [{ cle: 'entreprise-3', champ: 'email', libelle: 'e-mail' }] }),
  ],
}
const FICHE = { id: 5, formation_intitule: 'Management d’équipe', date_debut: '2027-01-12', date_fin: '2027-01-13',
  modalite: 'PRESENTIEL', lieu: 'Lyon', formateurs: [], entreprises: [], nombre_apprenants: 3, nombre_formateurs: 0,
  nombre_entreprises: 2, nombre_jours: 2 }
const EXCEL = { id: 3, intitule: 'Excel' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ type = 'CONVENTION', nom = 'Convention de formation', signature = REGLAGE, fenetre = CONVENTION,
  envoi = { session_id: 5, reference: 'CONVENTION', envoyes: 1, echecs: 0, noms_echecs: [] } } = {}) {
  let preparation = fenetre
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/yousign/')) return ok({ connecte: true, environnement: 'Sandbox' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.includes('/signatures/preparer')) return ok(preparation)
    if (url.includes('/signatures/personnes/')) {
      preparation = { ...preparation, personnes: preparation.personnes.map((p) => ({ ...p, manques: [] })) }
      return ok({ cle: 'entreprise-3' })
    }
    if (url.endsWith('/signatures/') && options.method === 'POST') return ok(envoi, 201)
    if (url.endsWith('/sessions/5/')) return ok(FICHE)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [] })
    if (url.endsWith('/sessions/5/signatures/')) {
      return ok([{ id: 1, document: 'Convention de formation', version: 'Personnalisé', destinataire: 'Cobalt Industrie',
        statut: 'EN_ATTENTE', statut_libelle: 'En attente', date_envoi: '2027-01-05T10:00:00Z' }])
    }
    // Formation n° 3 « Excel » : son dossier et sa copie du document type (SCRUM-219)
    if (url.endsWith('/formations/3/modeles/')) return ok({ formation: EXCEL, modeles: [] })
    if (url.includes('/formations/3/modeles/')) {
      return ok({ id: 9, formation: EXCEL, type, origine: 'COPIE', nom, statut: 'FORMATION', identique_generique: true,
        contenu: `<h1>${nom}</h1>${signature ? BLOC : ''}`, variables: [], signature })
    }
    if (url.includes('/modeles/')) {
      return ok({ type, nom, statut: 'PERSONNALISE', contenu: `<h1>${nom}</h1>${signature ? BLOC : ''}`, variables: [], signature })
    }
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
  Element.prototype.scrollIntoView ??= () => {}
})

async function ouvrirDocument(adresse = '/bibliotheque/documents-types/convention', nom = 'Convention de formation') {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
  await screen.findByRole('textbox', { name: nom })
}
async function ouvrirFenetre(nomBouton = 'Envoyer pour signature') {
  fireEvent.click(screen.getByRole('button', { name: nomBouton }))
  const fenetre = await screen.findByRole('dialog', { name: 'Envoyer pour signature' })
  await within(fenetre).findByText(/version envoyée/)
  return fenetre
}
const ligne = (fenetre, nom) => within(fenetre).getByText(nom).closest('.ens-personne')
const preparations = (fetchMock) => fetchMock.mock.calls.map(([url]) => url).filter((u) => u.includes('/signatures/preparer'))

describe('Bouton « Envoyer pour signature » (SCRUM-262)', () => {
  it('CA1 : sur une convention ouverte, après « Enregistrer »', async () => {
    simulerBackend()
    await ouvrirDocument()
    const actions = screen.getByRole('button', { name: 'Enregistrer' }).parentElement
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent.trim()).slice(-2))
      .toEqual(['Enregistrer', 'Envoyer pour signature'])
  })

  it('CA1 : pas sur le programme ni sur les CGV', async () => {
    simulerBackend({ type: 'PROGRAMME', nom: 'Programme de la formation', signature: null })
    await ouvrirDocument('/bibliotheque/documents-types/programme', 'Programme de la formation')
    expect(screen.queryByRole('button', { name: /pour signature|Signer et envoyer/ })).toBeNull()
    cleanup()
    simulerBackend({ type: 'CGV', nom: 'Conditions générales de vente', signature: null })
    await ouvrirDocument('/bibliotheque/documents-types/cgv', 'Conditions générales de vente')
    expect(screen.queryByRole('button', { name: /pour signature|Signer et envoyer/ })).toBeNull()
  })

  it('CA1 : pas sur un brouillon jamais enregistré (RG-M33)', async () => {
    simulerBackend()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [{
      pathname: '/bibliotheque/formations/3/documents/nouveau', state: { nom: 'Charte', signe: true, formation: EXCEL },
    }] })} />)
    await screen.findByRole('textbox', { name: 'Charte' })
    expect(screen.queryByRole('button', { name: /pour signature|Signer et envoyer/ })).toBeNull()
  })

  it('CA10 : certificat signé par l’organisme seul : « Signer et envoyer »', async () => {
    simulerBackend({ type: 'CERTIFICAT', nom: 'Certificat de réalisation', signature: { ...REGLAGE, signataires: ['organisme'] } })
    await ouvrirDocument('/bibliotheque/documents-types/certificat', 'Certificat de réalisation')
    expect(screen.getByRole('button', { name: 'Signer et envoyer' })).toBeTruthy()
  })
})

describe('Fenêtre « Envoyer pour signature » (SCRUM-262)', () => {
  it('en haut, le document et la version qui part ; la session ; CA4 : les entreprises pour une convention', async () => {
    simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    expect(within(fenetre).getByText('Convention de formation')).toBeTruthy()
    expect(within(fenetre).getByText('Bibliothèque · version envoyée : Personnalisé')).toBeTruthy()
    expect(within(fenetre).getByLabelText('Session').value).toBe('5')
    expect(within(fenetre).getByText('Entreprises (1 sur 3)')).toBeTruthy()
    expect(within(fenetre).getByText('Cobalt Industrie, Orion SA'.split(', ')[0])).toBeTruthy()
    expect(within(fenetre).getByText(/L’entreprise cliente · L’organisme — dans n’importe quel ordre/)).toBeTruthy()
  })

  it('CA5 : une personne déjà en cours est grisée « Déjà envoyé » et ne peut pas être cochée', async () => {
    simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    const delta = ligne(fenetre, 'Delta Conseil')
    expect(within(delta).getByText('Déjà envoyé')).toBeTruthy()
    expect(within(delta).getByRole('checkbox').disabled).toBe(true)
    expect(within(ligne(fenetre, 'Cobalt Industrie')).getByRole('checkbox').checked).toBe(true)
  })

  it('CA7 : « Information manquante : e-mail », « Compléter » enregistre dans la fiche, puis la personne se coche', async () => {
    const fetchMock = simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    const orion = ligne(fenetre, 'Orion SA')
    expect(within(orion).getByText('Information manquante : e-mail')).toBeTruthy()
    expect(within(orion).getByRole('checkbox').disabled).toBe(true)
    fireEvent.click(within(orion).getByRole('button', { name: 'Compléter' }))
    fireEvent.change(within(fenetre).getByLabelText('E-mail'), { target: { value: 'contact@orion.fr' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(within(ligne(fenetre, 'Orion SA')).getByRole('checkbox').disabled).toBe(false))
    const put = fetchMock.mock.calls.find(([url]) => url.includes('/signatures/personnes/'))
    expect(put[0]).toContain('/signatures/personnes/entreprise-3/')
    expect(JSON.parse(put[1].body)).toEqual({ email: 'contact@orion.fr' })
    expect(within(ligne(fenetre, 'Orion SA')).getByRole('checkbox').checked).toBe(true)
  })

  it('CA8 : « Modifier les réglages » change l’expiration pour cet envoi ; « Sans code » : avertissement', async () => {
    const fetchMock = simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Modifier les réglages' }))
    fireEvent.change(within(fenetre).getByLabelText('Expire après'), { target: { value: '7' } })
    fireEvent.change(within(fenetre).getByLabelText('Vérification du signataire'), { target: { value: 'aucune' } })
    expect(within(fenetre).getByText('Sans code, la preuve de signature est plus faible.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer 1 pour signature' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, o]) => u.endsWith('/signatures/') && o?.method === 'POST')).toBe(true))
    const [, options] = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/signatures/') && o?.method === 'POST')
    expect(JSON.parse(options.body)).toEqual({ reference: 'CONVENTION', session: 5, personnes: ['entreprise-1'],
      signataires: ['entreprise', 'organisme'], reglages: { verification: 'aucune', expiration_jours: 7, relance_jours: 3 } })
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'PUT')).toBe(false) // le modèle n'est pas enregistré
  })

  it('code SMS : une personne sans téléphone devient « Information manquante : téléphone » (RG-S19)', async () => {
    simulerBackend({ fenetre: { ...CONVENTION, personnes: [personne('entreprise-1', 'Cobalt Industrie', 'x',
      { manques: [{ cle: 'entreprise-1', champ: 'telephone', libelle: 'téléphone' }] })] } })
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    expect(within(ligne(fenetre, 'Cobalt Industrie')).getByRole('checkbox').checked).toBe(true)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Modifier les réglages' }))
    fireEvent.change(within(fenetre).getByLabelText('Vérification du signataire'), { target: { value: 'sms' } })
    expect(within(fenetre).getByText('Information manquante : téléphone')).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Envoyer pour signature' }).disabled).toBe(true)
  })

  it('CA11 : après l’envoi, la Session s’ouvre sur l’onglet Documents avec chaque exemplaire et son statut', async () => {
    simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer 1 pour signature' }))
    expect(await screen.findByText('1 exemplaire envoyé pour signature.')).toBeTruthy()
    expect((await screen.findByRole('tab', { name: 'Documents' })).getAttribute('aria-selected')).toBe('true')
    const signatures = await screen.findByRole('region', { name: 'Signatures électroniques' })
    expect(within(signatures).getByText('Cobalt Industrie')).toBeTruthy()
    expect(within(signatures).getByText('En attente')).toBeTruthy()
  })

  it('CA3 : depuis un document d’une formation, la fenêtre demande seulement les sessions de cette formation', async () => {
    const fetchMock = simulerBackend()
    await ouvrirDocument('/bibliotheque/formations/3/convention', 'Convention de formation')
    await ouvrirFenetre()
    expect(preparations(fetchMock)[0]).toContain('formation=3')
  })

  it('changer de session recharge les personnes de cette session', async () => {
    const fetchMock = simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    fireEvent.change(within(fenetre).getByLabelText('Session'), { target: { value: '6' } })
    await waitFor(() => expect(preparations(fetchMock).at(-1)).toContain('session=6'))
  })

  it('CA9 : certificat d’une session pas terminée : message, pas d’envoi possible', async () => {
    simulerBackend({ type: 'CERTIFICAT', nom: 'Certificat de réalisation', signature: { ...REGLAGE, signataires: ['organisme'] },
      fenetre: { ...CONVENTION, organisme_seul: true, blocage: { code: 'SESSION_PAS_TERMINEE',
        message: 'Le certificat de réalisation s’envoie seulement après la fin de la session. Choisissez une session terminée.' } } })
    await ouvrirDocument('/bibliotheque/documents-types/certificat', 'Certificat de réalisation')
    const fenetre = await ouvrirFenetre('Signer et envoyer')
    expect(within(fenetre).getByText(/s’envoie seulement après la fin de la session/)).toBeTruthy()
    expect(within(fenetre).queryByRole('button', { name: /Signer et envoyer/ })).toBeNull()
    expect(within(fenetre).getByRole('button', { name: 'Fermer' })).toBeTruthy()
  })

  it('document sans zone de signature : « Ajouter la signature » ouvre la carte du document', async () => {
    simulerBackend({ signature: null, fenetre: { ...CONVENTION, blocage: { code: 'SANS_ZONE', message: 'Ce document n’a pas encore de zone de signature.' } } })
    await ouvrirDocument()
    expect(screen.getByRole('button', { name: /^Signature électronique/ }).getAttribute('aria-expanded')).toBe('false')
    const fenetre = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('button', { name: /Ajouter la signature/ }))
    expect(screen.queryByRole('dialog', { name: 'Envoyer pour signature' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Signature électronique/ }).getAttribute('aria-expanded')).toBe('true')
  })

  it('formation sans session : message', async () => {
    simulerBackend({ fenetre: { document: CONVENTION.document, sessions: [], session: null, blocage: {
      code: 'SANS_SESSION', message: 'Aucune session n’est prévue pour cette formation.' } } })
    await ouvrirDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer pour signature' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Envoyer pour signature' })
    expect(await within(fenetre).findByText('Aucune session n’est prévue pour cette formation.')).toBeTruthy()
    expect(within(fenetre).queryByLabelText('Session')).toBeNull()
  })

  it('erreur de l’envoi : message dans la fenêtre', async () => {
    simulerBackend()
    await ouvrirDocument()
    const fenetre = await ouvrirFenetre()
    const fetchActuel = vi.mocked(fetch).getMockImplementation()
    vi.mocked(fetch).mockImplementation(async (url, options = {}) => (url.endsWith('/signatures/') && options.method === 'POST'
      ? ok({ code: 'DEJA_ENVOYE', detail: 'Ce document a déjà été envoyé à Cobalt Industrie pour cette session.' }, 409)
      : fetchActuel(url, options)))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer 1 pour signature' }))
    expect(await within(fenetre).findByText('Ce document a déjà été envoyé à Cobalt Industrie pour cette session.')).toBeTruthy()
  })
})

describe('Règles de la fenêtre (SCRUM-262)', () => {
  it('libellés, note et messages', () => {
    expect(libelleBouton(true, 0)).toBe('Signer et envoyer')
    expect(libelleBouton(true, 3)).toBe('Signer et envoyer à 3')
    expect(libelleBouton(false, 2)).toBe('Envoyer 2 pour signature')
    expect(note({ organismeSeul: true, nombre: 2, famille: 'apprenants' })).toContain('Vous signez une seule fois')
    expect(note({ organismeSeul: false, nombre: 0, famille: 'entreprises' })).toBe('Cochez au moins une entreprise.')
    expect(note({ organismeSeul: false, nombre: 0, famille: 'formateurs' })).toBe('Cochez le formateur.')
    expect(note({ organismeSeul: false, nombre: 0, famille: 'apprenants' })).toBe('Cochez au moins un apprenant.')
    expect(note({ organismeSeul: false, nombre: 1, famille: 'apprenants' })).toContain('1 exemplaire va partir')
    expect(note({ organismeSeul: true, nombre: 1, famille: 'apprenants' })).toContain('l’apprenant reçoit')
    expect(messageEnvoye({ envoyes: 2, echecs: 1, noms_echecs: ['Paul Garnier'] }))
      .toBe('2 exemplaires envoyés pour signature. Pas envoyé (Yousign ne répond pas) : Paul Garnier.')
    expect(resumeSignataires(['organisme'], false)).toBe('L’organisme.')
    expect(resumeSignataires(['apprenant', 'organisme'], true)).toBe('L’apprenant puis L’organisme')
  })

  it('cochable, à compléter, organisme seul', () => {
    const sansTel = personne('apprenant-1', 'Paul', 'x', { manques: [{ cle: 'apprenant-1', champ: 'telephone', libelle: 'téléphone' }] })
    expect(cochable(sansTel, 'email')).toBe(true)
    expect(cochable(sansTel, 'sms')).toBe(false)
    expect(aCompleter(sansTel, 'email')).toBeNull()
    expect(aCompleter(sansTel, 'sms').cle).toBe('apprenant-1')
    const sansEntreprise = personne('apprenant-2', 'Léa', 'x', { manques: [{ cle: null, champ: 'entreprise', libelle: 'signataire' }] })
    expect(aCompleter(sansEntreprise, 'email')).toBeNull()
    expect(organismeSeul({ reglage: { signataires: ['organisme'] }, actif: true })).toBe(true)
    expect(organismeSeul({ reglage: { signataires: ['organisme'] }, actif: false })).toBe(false)
  })
})

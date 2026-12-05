import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-269 (RG-E13, RG-E41, RG-E42) : « Envoyer le lien » sur la ligne d'un apprenant (feuille du gestionnaire,
// écran du formateur), « Pas d'adresse e-mail », message des liens envoyés au lancement à distance, page du lien
// personnel (signature directe, sans code). API simulée ; QR code et dessin simulés.
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const ligne = (id, nom, autres = {}) => ({ id, nom, signature: null, sans_email: false, lien_envoye: false, ...autres })
const FEUILLE = (statut = 'EN_COURS', apprenants = null) => ({
  id: 4, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30',
  lieu: 'En salle · Lyon', formateur: 'Nadia Benali', remplacant: false, statut, attendus: 3, signes: 1,
  formation: 'Excel intermédiaire', date_libelle: '07/12/2026', session_id: 5, horaires_modifies: false,
  organisme: { nom: 'Centre', nda: '', adresse: 'Lyon' }, signature_formateur: null, modifications: [],
  modifiable: { apprenants: statut !== 'CLOTUREE', formateur: false, modele: false, horaires: false },
  apprenants: apprenants || [
    ligne(1, 'Paul Garnier'), ligne(2, 'Inès Moreau', { sans_email: true }),
    ligne(3, 'Léa Roux', { signature: 'data:image/png;base64,L', signe_a: '9h04', statut: 'PRESENT', statut_libelle: 'Présent' }),
  ],
})

function simuler(routes) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    for (const [motif, reponse] of routes) if (motif.test(url)) return reponse(url, options)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const posts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST').map(([u]) => u)

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = () => ({ beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} })
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,SIGNATURE'
  HTMLCanvasElement.prototype.setPointerCapture = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
}
const ligneDe = (nom) => screen.getByRole('cell', { name: new RegExp(`^${nom}`) })

describe('« Envoyer le lien » sur la feuille du gestionnaire (SCRUM-269)', () => {
  it('CA1 : seulement sur une feuille en cours, pour un apprenant qui n’a pas signé ; « Pas d’adresse e-mail »', async () => {
    simuler([[/\/emargement\/4\/$/, () => ok(FEUILLE())]])
    afficher('/sessions/5/emargement/4')
    await screen.findByRole('button', { name: 'Envoyer le lien à Paul Garnier' })
    expect(within(ligneDe('Inès Moreau')).getByText('Pas d’adresse e-mail')).toBeTruthy()
    expect(within(ligneDe('Inès Moreau')).queryByRole('button')).toBeNull()
    expect(within(ligneDe('Léa Roux')).queryByRole('button', { name: /lien/ })).toBeNull()
  })

  it('CA1 : pas de bouton sur une feuille à lancer ni clôturée', async () => {
    for (const statut of ['A_LANCER', 'CLOTUREE']) {
      simuler([[/\/emargement\/4\/$/, () => ok(FEUILLE(statut))]])
      afficher('/sessions/5/emargement/4')
      await screen.findByText('Paul Garnier')
      expect(screen.queryByRole('button', { name: /le lien/ })).toBeNull()
      expect(screen.queryByText('Pas d’adresse e-mail')).toBeNull()
      cleanup()
    }
  })

  it('envoi : message, « lien envoyé » et « Renvoyer le lien » ; un refus affiche son message', async () => {
    const envoyee = FEUILLE('EN_COURS', [ligne(1, 'Paul Garnier', { lien_envoye: true }), ligne(2, 'Inès Moreau')])
    const fetchMock = simuler([
      [/\/apprenants\/1\/lien$/, () => ok({ ...envoyee, message: 'Lien personnel envoyé à Paul Garnier.' })],
      [/\/apprenants\/2\/lien$/, () => ok({ code: 'ENVOI_IMPOSSIBLE', detail: 'Le lien n’a pas pu être envoyé.' }, 400)],
      [/\/emargement\/4\/$/, () => ok(FEUILLE('EN_COURS', [ligne(1, 'Paul Garnier'), ligne(2, 'Inès Moreau')]))],
    ])
    afficher('/sessions/5/emargement/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Envoyer le lien à Paul Garnier' }))
    expect(await screen.findByText('Lien personnel envoyé à Paul Garnier.')).toBeTruthy()
    expect(posts(fetchMock)).toEqual(['/api/sessions/5/emargement/4/apprenants/1/lien'])
    expect(within(ligneDe('Paul Garnier')).getByText('lien envoyé')).toBeTruthy()
    expect(within(ligneDe('Paul Garnier')).getByRole('button').textContent).toBe('Renvoyer le lien')
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer le lien à Inès Moreau' }))
    expect(await screen.findByText('Le lien n’a pas pu être envoyé.')).toBeTruthy()
  })
})

describe('Écran du formateur (SCRUM-269)', () => {
  it('par son lien : « Envoyer le lien » sur la ligne d’un apprenant en attente', async () => {
    const fetchMock = simuler([
      [/\/apprenants\/1\/lien$/, () => ok({ ...FEUILLE('EN_COURS', [ligne(1, 'Paul Garnier', { lien_envoye: true })]),
        message: 'Lien personnel envoyé à Paul Garnier.' })],
      [/\/qr$/, () => ok({ jeton: 'qr', renouveler_dans: 5, fin: '12h30', signature_possible: true })],
      [/\/feuilles\/4\/$/, () => ok(FEUILLE())],
    ])
    afficher('/emargement/formateur/lien-f/4')
    const envoyer = await screen.findByRole('button', { name: 'Envoyer le lien à Paul Garnier' })
    expect(screen.getByText('Pas d’adresse e-mail')).toBeTruthy() // Inès
    expect(screen.queryByRole('button', { name: /le lien à Léa Roux/ })).toBeNull() // a signé
    fireEvent.click(envoyer)
    expect(await screen.findByText('Lien personnel envoyé à Paul Garnier.')).toBeTruthy()
    expect(posts(fetchMock)).toEqual(['/api/emargement/formateur/lien-f/feuilles/4/apprenants/1/lien'])
    expect(screen.getByRole('button', { name: 'Renvoyer le lien à Paul Garnier' })).toBeTruthy()
  })

  it('CA5 : à distance, le message des liens envoyés au lancement s’affiche', async () => {
    simuler([
      [/\/lancer$/, () => ok({ ...FEUILLE(), message: 'Demi-journée à distance : lien personnel envoyé par e-mail à 2 apprenants.' })],
      [/\/qr$/, () => ok({ jeton: 'qr', renouveler_dans: 5, fin: '12h30', signature_possible: true })],
      [/\/feuilles\/4\/$/, () => ok({ ...FEUILLE('A_LANCER'), lancement_possible: true })],
    ])
    afficher('/emargement/formateur/lien-f/4')
    const cadre = await screen.findByRole('img', { name: 'Signature du formateur' })
    fireEvent.pointerDown(cadre, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(cadre, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(cadre, { pointerId: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Signer et ouvrir la demi-journée' }))
    expect(await screen.findByText('Demi-journée à distance : lien personnel envoyé par e-mail à 2 apprenants.')).toBeTruthy()
  })
})

describe('Page du lien personnel (SCRUM-269)', () => {
  const BASE = { formation: 'Excel intermédiaire', date_libelle: '07/12/2026', periode_libelle: 'Matin', heure_fin: '12h30' }

  it('CA2 : la signature directement, au nom de l’apprenant, sans code ni « Ce n’est pas moi »', async () => {
    let envoye
    const fetchMock = simuler([
      [/\/emargement\/lien\/l-1\/signer$/, (u, o) => { envoye = JSON.parse(o.body); return ok({ ...BASE, etape: 'SIGNE', prenom: 'Paul', signe_a: '9h04' }) }],
      [/\/emargement\/lien\/l-1\/$/, () => ok({ ...BASE, etape: 'SIGNER', prenom: 'Paul' })],
    ])
    afficher('/emargement/lien/l-1')
    expect(await screen.findByRole('heading', { name: 'Bonjour Paul' })).toBeTruthy()
    expect(screen.getByText('Signez avec le doigt pour confirmer votre présence (lien personnel).')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ce n’est pas moi' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Qui êtes-vous ?' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Valider ma présence' }))
    expect(screen.getByRole('alert').textContent).toBe('Signez avec le doigt dans le cadre pour confirmer votre présence.')
    const cadre = screen.getByRole('img', { name: 'Votre signature' })
    fireEvent.pointerDown(cadre, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(cadre, { pointerId: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Valider ma présence' }))
    expect(await screen.findByRole('heading', { name: 'Présence enregistrée à 9 h 04 ✓' })).toBeTruthy()
    expect(envoye).toEqual({ signature: 'data:image/png;base64,SIGNATURE' })
    expect(fetchMock.mock.calls.every(([, o]) => !o || o.credentials === 'include')).toBe(true)
  })

  it('CA3 : refusé avant l’ouverture et après l’heure de fin ; déjà signé', async () => {
    for (const [reponse, texte] of [
      [ok({ code: 'PAS_OUVERTE', detail: 'Cette demi-journée n’est pas encore ouverte.' }, 409), 'Cette demi-journée n’est pas encore ouverte.'],
      [ok({ code: 'TERMINEE', detail: 'La demi-journée est terminée.' }, 410), 'La demi-journée est terminée.'],
    ]) {
      simuler([[/\/emargement\/lien\/l-1\/$/, () => reponse]])
      afficher('/emargement/lien/l-1')
      expect((await screen.findByRole('alert')).textContent).toBe(texte)
      cleanup()
    }
    simuler([[/\/emargement\/lien\/l-1\/$/, () => ok({ ...BASE, etape: 'DEJA_SIGNE', prenom: 'Paul', signe_a: '9h04' })]])
    afficher('/emargement/lien/l-1')
    expect(await screen.findByRole('heading', { name: 'Vous avez déjà signé à 9 h 04.' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Valider ma présence' })).toBeNull())
  })
})

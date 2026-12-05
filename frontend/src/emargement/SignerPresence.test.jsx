import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { FeuilleEmargement } from './FeuilleConsultation'

// SCRUM-268 (RG-E09 à RG-E12) : le téléphone de l'apprenant après le scan du QR code : choix du nom, code à 6 chiffres,
// téléphone reconnu, signature, « déjà signé », « Ce n'est pas moi ». API simulée ; dessin simulé (pas de canvas en test).
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const BASE = { formation: 'Excel intermédiaire', date_libelle: '07/12/2026', periode_libelle: 'Matin', heure_fin: '12h30' }
const CHOISIR = { ...BASE, etape: 'CHOISIR', acces: 'acces-1', apprenants: [
  { id: 1, nom: 'Paul Garnier', entreprise: 'Bâti Sud' }, { id: 2, nom: 'Inès Moreau', entreprise: '' }] }
const SIGNER = { ...BASE, etape: 'SIGNER', prenom: 'Paul' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const refus = (code, detail, status = 400) => ok({ code, detail }, status)

// `reponses` : une fonction par action du téléphone (scan, code, verifier, pas-moi, signer, etat)
function simuler(reponses) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    const corps = options.body ? JSON.parse(options.body) : undefined
    if (url.includes('/emargement/scan/')) return reponses.scan()
    const action = url.match(/\/emargement\/presence\/[^/]+\/(.*)$/)[1] || 'etat'
    return reponses[action](corps)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const appels = (fetchMock, fin) => fetchMock.mock.calls.filter(([u]) => u.endsWith(fin))

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = () => ({ beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} })
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,SIGNATURE'
  HTMLCanvasElement.prototype.setPointerCapture = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear() })

function afficher(jeton = 'jeton-1') {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/emargement/scan/${jeton}`] })} />)
}
function dessiner() {
  const cadre = screen.getByRole('img', { name: 'Votre signature' })
  fireEvent.pointerDown(cadre, { clientX: 10, clientY: 10, pointerId: 1 })
  fireEvent.pointerMove(cadre, { clientX: 60, clientY: 40, pointerId: 1 })
  fireEvent.pointerUp(cadre, { pointerId: 1 })
}
async function jusquAuCode(reponses) {
  const fetchMock = simuler({ scan: () => ok(CHOISIR), code: () => ok({ apprenant: 1, email_masque: 'p•••@exemple.fr' }), ...reponses })
  afficher()
  fireEvent.click(await screen.findByRole('button', { name: /^Paul Garnier/ }))
  await screen.findByRole('heading', { name: 'Vérification' })
  return fetchMock
}
const saisir = (code) => {
  fireEvent.change(screen.getByLabelText('Code reçu'), { target: { value: code } })
  fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
}

describe('Signer sa présence avec le QR code (SCRUM-268)', () => {
  it('CA1 : le scan ouvre la page de signature, sans compte : « Qui êtes-vous ? »', async () => {
    simuler({ scan: () => ok(CHOISIR) })
    afficher()
    expect(await screen.findByRole('heading', { name: 'Qui êtes-vous ?' })).toBeTruthy()
    expect(screen.getByText('07/12/2026 · Matin · signature possible jusqu’à 12 h 30')).toBeTruthy()
    const noms = within(screen.getByRole('list')).getAllByRole('button').map((b) => b.textContent)
    expect(noms).toEqual(['Paul GarnierBâti Sud', 'Inès Moreau'])
  })

  it('CA2 : choisir son nom envoie un code ; l’e-mail est masqué', async () => {
    let choisi
    const fetchMock = await jusquAuCode({ code: (corps) => { choisi = corps; return ok({ apprenant: 1, email_masque: 'p•••@exemple.fr' }) } })
    expect(choisi).toEqual({ apprenant: 1 })
    expect(screen.getByText('p•••@exemple.fr')).toBeTruthy()
    expect(screen.getByText(/Il est valable 10 minutes\./)).toBeTruthy()
    expect(appels(fetchMock, '/code')[0][1].credentials).toBe('include')
  })

  it('CA3 : code faux, puis plus valable : « Recevoir un nouveau code »', async () => {
    let essais = 0
    const fetchMock = await jusquAuCode({
      verifier: () => (++essais < 3
        ? refus('CODE_FAUX', `Code incorrect. Il vous reste ${3 - essais} essai${3 - essais > 1 ? 's' : ''}.`)
        : refus('CODE_PERIME', 'Code incorrect 3 fois : ce code n’est plus valable. Demandez un nouveau code.', 410)),
    })
    saisir('12')
    expect(screen.getByRole('alert').textContent).toBe('Saisissez les 6 chiffres du code reçu par e-mail.')
    expect(appels(fetchMock, '/verifier')).toHaveLength(0)
    saisir('111111')
    expect((await screen.findByRole('alert')).textContent).toBe('Code incorrect. Il vous reste 2 essais.')
    saisir('111111')
    await screen.findByText('Code incorrect. Il vous reste 1 essai.')
    saisir('111111')
    await screen.findByText('Code incorrect 3 fois : ce code n’est plus valable. Demandez un nouveau code.')
    expect(screen.queryByLabelText('Code reçu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Recevoir un nouveau code' }))
    await waitFor(() => expect(appels(fetchMock, '/code')).toHaveLength(2))
    expect(await screen.findByLabelText('Code reçu')).toBeTruthy()
  })

  it('CA3 : trop de demandes : le message du serveur', async () => {
    await jusquAuCode({ code: vi.fn()
      .mockResolvedValueOnce(ok({ apprenant: 1, email_masque: 'p•••@exemple.fr' }))
      .mockResolvedValueOnce(refus('ATTENDRE', 'Un code vient d’être envoyé. Attendez 1 minute avant d’en demander un nouveau.', 429)) })
    fireEvent.click(screen.getByRole('button', { name: 'Recevoir un nouveau code' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Attendez 1 minute/)
  })

  it('CA4 : sans e-mail sur sa fiche : message, pas de code', async () => {
    simuler({ scan: () => ok(CHOISIR), code: () => refus('SANS_EMAIL', 'Votre fiche n’a pas d’adresse e-mail : vous ne pouvez pas signer. Contactez votre organisme de formation pour la compléter.') })
    afficher()
    fireEvent.click(await screen.findByRole('button', { name: 'Inès Moreau' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Contactez votre organisme de formation/)
    expect(screen.queryByRole('heading', { name: 'Vérification' })).toBeNull()
  })

  it('CA2, CA5 : bon code : signature ; téléphone reconnu : signature directe, sans code', async () => {
    let code
    await jusquAuCode({ verifier: (corps) => { code = corps; return ok(SIGNER) } })
    saisir('123456')
    expect(await screen.findByRole('heading', { name: 'Bonjour Paul' })).toBeTruthy()
    expect(code).toEqual({ apprenant: 1, code: '123456' })
    cleanup()
    const fetchMock = simuler({ scan: () => ok({ ...SIGNER, acces: 'acces-2' }) })
    afficher('jeton-2')
    expect(await screen.findByRole('heading', { name: 'Bonjour Paul' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Qui êtes-vous ?' })).toBeNull()
    expect(appels(fetchMock, '/code')).toHaveLength(0)
  })

  it('CA6 : « Ce n’est pas moi » retire le lien et relance l’identification ; autre groupe', async () => {
    const fetchMock = simuler({ scan: () => ok({ ...SIGNER, acces: 'acces-1' }), 'pas-moi': () => ok({ ...CHOISIR, acces: undefined }) })
    afficher()
    fireEvent.click(await screen.findByRole('button', { name: 'Ce n’est pas moi' }))
    expect(await screen.findByRole('heading', { name: 'Qui êtes-vous ?' })).toBeTruthy()
    expect(appels(fetchMock, '/pas-moi')[0][0]).toContain('/emargement/presence/acces-1/pas-moi')
    cleanup()
    simuler({ scan: () => ok({ ...BASE, etape: 'AUTRE_GROUPE', acces: 'a' }) })
    afficher()
    expect(await screen.findByText('Ce QR code n’est pas celui de votre groupe')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ce n’est pas moi' })).toBeTruthy()
  })

  it('CA6 : sur l’écran du code, « Ce n’est pas moi » revient à la liste', async () => {
    await jusquAuCode({})
    fireEvent.click(screen.getByRole('button', { name: 'Ce n’est pas moi' }))
    expect(await screen.findByRole('heading', { name: 'Qui êtes-vous ?' })).toBeTruthy()
  })

  it('CA7 : signature vide refusée ; signature valide : « Présence enregistrée à 9 h 04 ✓ »', async () => {
    let envoye
    const fetchMock = simuler({ scan: () => ok({ ...SIGNER, acces: 'acces-1' }),
      signer: (corps) => { envoye = corps; return ok({ ...SIGNER, etape: 'SIGNE', signe_a: '9h04' }) } })
    afficher()
    fireEvent.click(await screen.findByRole('button', { name: 'Valider ma présence' }))
    expect(screen.getByRole('alert').textContent).toBe('Signez avec le doigt dans le cadre pour confirmer votre présence.')
    expect(appels(fetchMock, '/signer')).toHaveLength(0)
    dessiner()
    fireEvent.click(screen.getByRole('button', { name: 'Valider ma présence' }))
    expect(await screen.findByRole('heading', { name: 'Présence enregistrée à 9 h 04 ✓' })).toBeTruthy()
    expect(screen.getByText('Merci Paul, bonne formation !')).toBeTruthy()
    expect(envoye).toEqual({ signature: 'data:image/png;base64,SIGNATURE' })
  })

  it('CA8 : un deuxième scan : « Vous avez déjà signé à 9 h 04. »', async () => {
    simuler({ scan: () => ok({ ...BASE, etape: 'DEJA_SIGNE', prenom: 'Paul', signe_a: '9h04', acces: 'a' }) })
    afficher()
    expect(await screen.findByRole('heading', { name: 'Vous avez déjà signé à 9 h 04.' })).toBeTruthy()
    expect(screen.getByText('Une seule signature par demi-journée.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Valider ma présence' })).toBeNull()
  })

  it('page rechargée : le QR code a expiré, le laissez-passer reprend la page', async () => {
    simuler({ scan: () => ok(CHOISIR) })
    afficher()
    await screen.findByRole('heading', { name: 'Qui êtes-vous ?' })
    cleanup()
    const fetchMock = simuler({ scan: () => refus('QR_EXPIRE', 'Ce QR code a expiré. Scannez celui affiché à l’écran.', 410),
      etat: () => ok({ ...SIGNER }) })
    afficher()
    expect(await screen.findByRole('heading', { name: 'Bonjour Paul' })).toBeTruthy()
    expect(appels(fetchMock, '/presence/acces-1/')).toHaveLength(1)
  })

  it('refus du serveur pendant la signature : la demi-journée est terminée', async () => {
    simuler({ scan: () => ok({ ...SIGNER, acces: 'a' }), signer: () => refus('TERMINEE', 'La demi-journée est terminée.', 410) })
    afficher()
    await screen.findByRole('heading', { name: 'Bonjour Paul' })
    dessiner()
    fireEvent.click(screen.getByRole('button', { name: 'Valider ma présence' }))
    expect((await screen.findByRole('alert')).textContent).toBe('La demi-journée est terminée.')
  })
})

describe('Feuille : signature de l’apprenant (SCRUM-268)', () => {
  it('signature, « Présent » et heure sur la feuille', () => {
    const feuille = { id: 3, date: '2026-12-07', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30',
      statut: 'EN_COURS', signes: 1, attendus: 2, lieu: 'En salle', formateur: 'Nadia Benali', formation: 'Excel',
      date_libelle: '07/12/2026', organisme: { nom: 'Centre', nda: '', adresse: '' }, signature_formateur: null,
      apprenants: [{ id: 1, nom: 'Paul Garnier', signature: 'data:image/png;base64,P', signe_a: '9h04', statut: 'PRESENT', statut_libelle: 'Présent' },
        { id: 2, nom: 'Inès Moreau', signature: null }] }
    render(<FeuilleEmargement feuille={feuille} />)
    expect(screen.getByRole('img', { name: 'Signature de Paul Garnier' }).getAttribute('src')).toBe('data:image/png;base64,P')
    expect(screen.getByText('Présent · 9 h 04')).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'Signature de Inès Moreau' })).toBeNull()
  })
})

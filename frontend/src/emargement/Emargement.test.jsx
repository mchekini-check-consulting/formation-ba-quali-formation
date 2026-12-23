import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { routes } from '../App'
import {
  adresseScan, aideLancement, dateCourte, heureLisible, joursDeLaPeriode, jourLisible, pastille, periodeParDefaut,
} from './reglesEmargement'

// Émargement, lot A (SCRUM-263 à 265) : onglet de la session, feuille, écran du formateur (compte et lien), QR code,
// page du QR code scanné, Paramètres › Émargement. API simulée ; QR code et dessin simulés (pas de canvas en test).
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async (texte) => `data:image/png;base64,${btoa(texte)}`) } }))

const feuille = (id, date, periode, statut, autres = {}) => ({
  id, date, periode, periode_libelle: periode === 'MATIN' ? 'Matin' : 'Après-midi',
  heure_debut: periode === 'MATIN' ? '9h00' : '13h30', heure_fin: periode === 'MATIN' ? '12h30' : '17h00',
  lieu: 'En salle · Lyon, salle A', distanciel: false, formateur: 'Nadia Benali', statut, statut_libelle: statut,
  attendus: 2, signes: 0, lancement_possible: statut === 'A_LANCER', lancement_a_partir_de: '8h45', ...autres,
})
const FEUILLES = [
  feuille(1, '2026-12-04', 'MATIN', 'NON_EMARGEE'), feuille(2, '2026-12-04', 'APRES_MIDI', 'CLOTUREE', { signes: 2 }),
  feuille(3, '2026-12-07', 'MATIN', 'EN_COURS', { signes: 1 }), feuille(4, '2026-12-07', 'APRES_MIDI', 'A_LANCER'),
  feuille(5, '2026-12-08', 'MATIN', 'A_VENIR'), feuille(6, '2026-12-08', 'APRES_MIDI', 'A_VENIR'),
]
const DETAIL = (f) => ({ ...f, formation: 'Excel intermédiaire', date_libelle: dateCourte(f.date), session_id: 5,
  organisme: { nom: 'Centre Lumière', nda: '11755555555', adresse: '1 rue de Lyon' },
  apprenants: [{ nom: 'Paul Garnier', signature: null }, { nom: 'Inès Moreau', signature: null }], signature_formateur: null })
const FICHE = { id: 5, formation_intitule: 'Excel intermédiaire', date_debut: '2026-12-04', date_fin: '2026-12-08',
  modalite: 'PRESENTIEL', lieu: 'Lyon', formateurs: [], entreprises: [], nombre_apprenants: 2, nombre_formateurs: 1,
  nombre_entreprises: 0, nombre_jours: 5 }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ feuilles = FEUILLES, lancer, scan, parametres } = {}) {
  let detail = null
  const fetchMock = vi.fn(async (url, options = {}) => {
    const methode = options.method || 'GET'
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(FICHE)
    if (url.endsWith('/sessions/5/emargement/')) return ok({ aujourd_hui: '2026-12-07', feuilles })
    const f = url.match(/emargement\/(\d+)\/(lancer|qr)?$/) || url.match(/feuilles\/(\d+)\/(lancer|qr)?$/)
    if (f && f[2] === 'lancer') {
      if (lancer) return lancer(JSON.parse(options.body))
      detail = { ...DETAIL(feuilles.find((x) => x.id === Number(f[1]))), statut: 'EN_COURS', signature_formateur: JSON.parse(options.body).signature }
      return ok(detail)
    }
    if (f && f[2] === 'qr') return ok({ jeton: 'jeton-123', renouveler_dans: 5, fin: '17h00', signature_possible: true })
    if (f) return ok(detail || DETAIL(feuilles.find((x) => x.id === Number(f[1]))))
    if (url.includes('/emargement/formateur/') && url.endsWith('/')) {
      return ok({ formation: 'Excel intermédiaire', formateur: 'Nadia Benali', aujourd_hui: '2026-12-07', feuilles })
    }
    if (url.includes('/emargement/scan/')) return scan ? scan() : ok({ formation: 'Excel intermédiaire', date_libelle: '07/12/2026', periode_libelle: 'Matin', heure_fin: '12h30' })
    if (url.endsWith('/organisme/emargement/')) {
      if (methode === 'PUT') return parametres ? parametres(JSON.parse(options.body)) : ok({ ...PARAMETRES, ...JSON.parse(options.body) })
      return ok(PARAMETRES)
    }
    if (url.endsWith('/lien') && methode === 'POST') return ok({ envoye: true })
    if (url.endsWith('/lien')) return ok({ chemin: '/emargement/formateur/lien-nadia' })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const PARAMETRES = { retard_minutes: 15, rappel_minutes: 10, alerte_absences: 2, avis_absence: true,
  prevenir_entreprise: false, matin_debut: '9h00', matin_fin: '12h30', apres_midi_debut: '13h30', apres_midi_fin: '17h00' }

beforeAll(() => {
  // Pas de dessin dans les tests : un cadre de signature simulé
  HTMLCanvasElement.prototype.getContext = () => ({ beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} })
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,SIGNATURE'
  HTMLCanvasElement.prototype.setPointerCapture = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function afficher(adresse, etat) {
  const router = createMemoryRouter(routes, { initialEntries: [etat ? { pathname: adresse, state: etat } : adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const signer = (cadre) => {
  fireEvent.pointerDown(cadre, { clientX: 10, clientY: 10, pointerId: 1 })
  fireEvent.pointerMove(cadre, { clientX: 60, clientY: 40, pointerId: 1 })
  fireEvent.pointerUp(cadre, { pointerId: 1 })
}

describe('Onglet Émargement de la session (SCRUM-263)', () => {
  it('juste après Planning ; Aujourd’hui par défaut ; matin et après-midi avec leur statut et leurs boutons', async () => {
    simulerBackend()
    afficher('/sessions/5', { onglet: 'emargement' })
    const onglet = await screen.findByRole('tab', { name: 'Émargement' })
    const noms = screen.getAllByRole('tab').map((t) => t.textContent)
    expect(noms[noms.indexOf('Émargement') - 1]).toMatch(/^Planning/)
    expect(onglet.getAttribute('aria-selected')).toBe('true')
    expect(await screen.findByRole('heading', { name: /Lundi 7 décembre/ })).toBeTruthy()
    const matin = screen.getByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(within(matin).getByText('En cours · 1/2')).toBeTruthy()
    expect(within(matin).getAllByRole('button').map((b) => b.textContent)).toEqual(['Voir la feuille', 'QR code'])
    const apres = screen.getByRole('article', { name: 'Après-midi 13 h 30 – 17 h 00' })
    expect(within(apres).getByText('À lancer')).toBeTruthy()
    expect(within(apres).getAllByRole('button').map((b) => b.textContent)).toEqual(['Ouvrir', '▶ Lancer'])
  })

  it('À venir et Passées : statuts « À venir », « Clôturé · 2/2 », « Non émargé »', async () => {
    simulerBackend()
    afficher('/sessions/5', { onglet: 'emargement' })
    fireEvent.click(await screen.findByRole('tab', { name: /À venir/ }))
    expect(screen.getAllByText('À venir', { selector: '.pill' })).toHaveLength(2)
    fireEvent.click(screen.getByRole('tab', { name: /Passées/ }))
    expect(screen.getByText('Clôturé · 2/2')).toBeTruthy()
    expect(screen.getByText('Non émargé')).toBeTruthy()
    // SCRUM-271 (RG-E21) : la feuille non émargée s'ouvre pour le commentaire du gestionnaire
    expect(within(screen.getByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Voir'])
  })

  it('« Ouvrir » affiche la feuille en pleine page, dans la présentation du PDF (RG-E47)', async () => {
    simulerBackend()
    const router = afficher('/sessions/5', { onglet: 'emargement' })
    fireEvent.click(await screen.findByRole('tab', { name: /À venir/ }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })).getByRole('button', { name: 'Ouvrir' }))
    const page = await screen.findByRole('article', { name: /Feuille d’émargement · 08\/12\/2026 Matin/ })
    expect(router.state.location.pathname).toBe('/sessions/5/emargement/5')
    expect(within(page).getByText('FEUILLE D’ÉMARGEMENT')).toBeTruthy()
    expect(within(page).getByText('Déclaration d’activité n° 11755555555')).toBeTruthy()
    expect(within(page).getByText('08/12/2026 · Matin')).toBeTruthy()
    expect(within(page).getAllByRole('row').map((r) => r.textContent)).toContain('Paul Garnier')
    fireEvent.click(screen.getByRole('link', { name: /Émargement de la session/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/5'))
  })
})

describe('Lancer une demi-journée (SCRUM-265)', () => {
  it('« Lancer » : écran formateur, signature obligatoire, puis QR code qui change toutes les 5 secondes', async () => {
    const fetchMock = simulerBackend()
    const router = afficher('/sessions/5', { onglet: 'emargement' })
    fireEvent.click(await screen.findByRole('button', { name: '▶ Lancer' }))
    expect(await screen.findByRole('heading', { name: 'Écran formateur · 07/12/2026 · Après-midi' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/sessions/5/emargement/4/ecran')
    fireEvent.click(screen.getByRole('button', { name: 'Signer et ouvrir la demi-journée' }))
    expect(screen.getByText('Signez dans le cadre pour ouvrir la demi-journée.')).toBeTruthy()
    signer(screen.getByRole('img', { name: 'Signature du formateur' }))
    fireEvent.click(screen.getByRole('button', { name: 'Signer et ouvrir la demi-journée' }))
    const qr = await screen.findByRole('img', { name: 'QR code à scanner pour signer sa présence' })
    expect(qr.getAttribute('src')).toBe(`data:image/png;base64,${btoa(adresseScan('jeton-123'))}`)
    const lancement = fetchMock.mock.calls.find(([u]) => u.endsWith('/lancer'))
    expect(JSON.parse(lancement[1].body)).toEqual({ signature: 'data:image/png;base64,SIGNATURE' })
    expect(screen.getByText('Projetez cet écran en salle')).toBeTruthy()
    expect(screen.getByText('Nouveau code dans 5 s')).toBeTruthy()
    expect(screen.getByText('Signature possible jusqu’à 17 h 00')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Plein écran' }))
    expect(screen.getByRole('button', { name: 'Quitter le plein écran' })).toBeTruthy()
  })

  it('le QR code est redemandé au serveur toutes les 5 secondes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = simulerBackend()
    afficher('/sessions/5/emargement/3/ecran')
    await screen.findByRole('img', { name: 'QR code à scanner pour signer sa présence' })
    const qrs = () => fetchMock.mock.calls.filter(([u]) => u.endsWith('/qr')).length
    const avant = qrs()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(qrs()).toBe(avant + 1)
  })

  it('trop tôt : bouton désactivé et heure d’ouverture ; refus du serveur affiché', async () => {
    simulerBackend({ feuilles: [feuille(4, '2026-12-07', 'APRES_MIDI', 'A_LANCER', { lancement_possible: false })] })
    afficher('/sessions/5/emargement/4/ecran')
    await screen.findByRole('heading', { name: /Écran formateur/ })
    expect(screen.getByText('Ouverture possible à partir de 8 h 45 (15 minutes avant le début).')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Signer et ouvrir la demi-journée' }).disabled).toBe(true)
    cleanup()
    simulerBackend({ lancer: () => ok({ code: 'LANCEMENT_TERMINE', detail: 'L’heure de fin est passée.' }, 400) })
    afficher('/sessions/5/emargement/4/ecran')
    signer(await screen.findByRole('img', { name: 'Signature du formateur' }))
    fireEvent.click(screen.getByRole('button', { name: 'Signer et ouvrir la demi-journée' }))
    expect(await screen.findByText('L’heure de fin est passée.')).toBeTruthy()
  })

  it('demi-journée non émargée : plus de signature possible', async () => {
    simulerBackend()
    afficher('/sessions/5/emargement/1/ecran')
    expect(await screen.findByText('Cette demi-journée n’a pas été ouverte : elle ne peut plus être signée.')).toBeTruthy()
  })
})

describe('Lien du formateur (SCRUM-264)', () => {
  it('sa page : ses demi-journées ; « Ouvrir l’écran » puis lancement par son lien', async () => {
    const fetchMock = simulerBackend()
    const router = afficher('/emargement/formateur/lien-nadia')
    expect(await screen.findByRole('heading', { name: 'Émargement · Excel intermédiaire' })).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull() // sans menu ni compte
    fireEvent.click(screen.getByRole('link', { name: 'Ouvrir l’écran' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/emargement/formateur/lien-nadia/4'))
    signer(await screen.findByRole('img', { name: 'Signature du formateur' }))
    fireEvent.click(screen.getByRole('button', { name: 'Signer et ouvrir la demi-journée' }))
    await screen.findByRole('img', { name: 'QR code à scanner pour signer sa présence' })
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/emargement/formateur/lien-nadia/feuilles/4/lancer'))).toBe(true)
  })

  it('lien plus valable : message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ code: 'LIEN_INVALIDE', detail: 'Ce lien n’est plus valable.' }, 404)))
    afficher('/emargement/formateur/vieux')
    expect(await screen.findByText('Ce lien n’est plus valable.')).toBeTruthy()
  })

  it('onglet Formateurs : « Renvoyer le lien » et « Copier le lien »', async () => {
    const fetchMock = simulerBackend()
    vi.stubGlobal('fetch', vi.fn(async (url, options) => (url.endsWith('/sessions/5/formateurs/')
      ? ok({ formateurs: [{ id: 9, prenom: 'Nadia', nom: 'Benali', email: 'nadia@exemple.fr' }] })
      : fetchMock(url, options))))
    const ecrire = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: ecrire }, configurable: true })
    afficher('/sessions/5', { onglet: 'formateurs' })
    fireEvent.click(await screen.findByRole('button', { name: 'Renvoyer le lien par e-mail' }))
    expect(await screen.findByText('Lien d’émargement renvoyé à Nadia Benali.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copier le lien' }))
    expect(await screen.findByText('Lien d’émargement copié.')).toBeTruthy()
    expect(ecrire).toHaveBeenCalledWith(`${window.location.origin}/emargement/formateur/lien-nadia`)
  })
})

describe('QR code scanné par l’apprenant (SCRUM-265)', () => {
  it('QR code valable : la demi-journée est reconnue', async () => {
    simulerBackend()
    afficher('/emargement/scan/jeton-123')
    expect(await screen.findByText('Excel intermédiaire')).toBeTruthy()
    expect(screen.getByText('07/12/2026 · Matin · signature possible jusqu’à 12 h 30')).toBeTruthy()
  })

  it('QR code expiré : « Ce QR code a expiré. Scannez celui affiché à l’écran. »', async () => {
    simulerBackend({ scan: () => ok({ code: 'QR_EXPIRE', detail: 'Ce QR code a expiré. Scannez celui affiché à l’écran.' }, 410) })
    afficher('/emargement/scan/vieux')
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Ce QR code a expiré. Scannez celui affiché à l’écran.')
  })
})

describe('Paramètres › Émargement (SCRUM-263, RG-E34)', () => {
  const puts = (fetchMock) => fetchMock.mock.calls.filter(([u, o]) => u.endsWith('/organisme/emargement/') && o?.method === 'PUT')
  async function carteChargee() {
    const carte = await screen.findByRole('region', { name: 'Émargement' })
    await waitFor(() => expect(within(carte).getByLabelText('Retard à partir de').value).toBe('15'))
    return carte
  }

  it('la phrase, puis Présence, Horaires par défaut et Entreprises clientes, chacune avec son petit titre', async () => {
    simulerBackend()
    afficher('/parametres/emargement')
    const carte = await carteChargee()
    expect(within(carte).getByText(/^Ces réglages valent pour toutes les sessions\. La clôture automatique/)).toBeTruthy()
    expect(within(carte).getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
      .toEqual(['Présence', 'Horaires par défaut', 'Entreprises clientes'])
    expect(within(carte).getByLabelText('Rappel automatique').value).toBe('10')
    expect(within(carte).getByLabelText('Alerte d’absences répétées').value).toBe('2')
    expect(within(carte).getByLabelText('Retard à partir de').getAttribute('aria-describedby')).toBe('em-retard-aide')
    expect(within(carte).getByText('Après ce délai, l’apprenant qui signe est noté « Retard ».')).toBeTruthy()
    expect(within(carte).getByText('Utilisés pour les feuilles quand le planning ne donne pas d’horaires.')).toBeTruthy()
    expect(within(carte).getByLabelText('Matin : début').value).toBe('09:00')
    expect(within(carte).getByLabelText('Après-midi : fin').value).toBe('17:00')
    const interrupteur = within(carte).getByRole('switch', { name: /Prévenir l’entreprise des absences de ses salariés/ })
    expect(interrupteur.type).toBe('checkbox')
    // Libellé (SonarQube : un libellé de formulaire doit avoir un texte) : le texte est directement dans le bloc du libellé
    const texte = interrupteur.closest('label').lastElementChild
    expect(texte.firstChild.nodeType).toBe(Node.TEXT_NODE)
    expect(texte.firstChild.textContent.trim()).toBe('Prévenir l’entreprise des absences de ses salariés')
    expect(texte.querySelector('b')).toBeNull()
    expect(interrupteur.checked).toBe(false)
    expect(within(carte).queryByText(/Prévenir l’apprenant de son absence/)).toBeNull() // SCRUM-272 en attente
  })

  it('les changements ne sont plus enregistrés aussitôt : « Enregistrer » envoie tous les réglages et confirme', async () => {
    const fetchMock = simulerBackend()
    afficher('/parametres/emargement')
    const carte = await carteChargee()
    fireEvent.change(within(carte).getByLabelText('Retard à partir de'), { target: { value: '30' } })
    fireEvent.click(within(carte).getByRole('switch'))
    fireEvent.change(within(carte).getByLabelText('Matin : début'), { target: { value: '08:30' } })
    expect(puts(fetchMock)).toHaveLength(0)
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Réglages d’émargement enregistrés.')).toBeTruthy()
    expect(puts(fetchMock)).toHaveLength(1)
    expect(JSON.parse(puts(fetchMock)[0][1].body)).toEqual({ retard_minutes: 30, rappel_minutes: 10, alerte_absences: 2,
      prevenir_entreprise: true, matin_debut: '08:30', matin_fin: '12:30', apres_midi_debut: '13:30', apres_midi_fin: '17:00' })
  })

  it('« Rétablir les réglages d’origine » remet les valeurs d’origine dans l’écran, sans rien enregistrer', async () => {
    const fetchMock = simulerBackend()
    afficher('/parametres/emargement')
    const carte = await carteChargee()
    fireEvent.change(within(carte).getByLabelText('Retard à partir de'), { target: { value: '5' } })
    fireEvent.change(within(carte).getByLabelText('Rappel automatique'), { target: { value: '0' } })
    fireEvent.change(within(carte).getByLabelText('Alerte d’absences répétées'), { target: { value: '3' } })
    fireEvent.change(within(carte).getByLabelText('Après-midi : début'), { target: { value: '14:00' } })
    fireEvent.click(within(carte).getByRole('switch'))
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir les réglages d’origine' }))
    expect(within(carte).getByLabelText('Retard à partir de').value).toBe('15')
    expect(within(carte).getByLabelText('Rappel automatique').value).toBe('10')
    expect(within(carte).getByLabelText('Alerte d’absences répétées').value).toBe('2')
    expect(['Matin : début', 'Matin : fin', 'Après-midi : début', 'Après-midi : fin'].map((l) => within(carte).getByLabelText(l).value))
      .toEqual(['09:00', '12:30', '13:30', '17:00'])
    expect(within(carte).getByRole('switch').checked).toBe(false)
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('refus du serveur (fin avant le début) : message dans la carte', async () => {
    simulerBackend({ parametres: () => ok({ code: 'HORAIRES_INVALIDES', detail: 'L’heure de fin doit être après l’heure de début.' }, 400) })
    afficher('/parametres/emargement')
    const carte = await carteChargee()
    fireEvent.change(within(carte).getByLabelText('Matin : fin'), { target: { value: '08:00' } })
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(carte).findByRole('alert')).textContent).toBe('L’heure de fin doit être après l’heure de début.')
    expect(screen.queryByText('Réglages d’émargement enregistrés.')).toBeNull()
  })

  it('l’interrupteur se règle au clavier (case à cocher) ; contours visibles ; listes de 32 px', async () => {
    simulerBackend()
    afficher('/parametres/emargement')
    const carte = await carteChargee()
    const interrupteur = within(carte).getByRole('switch')
    interrupteur.focus()
    expect(document.activeElement).toBe(interrupteur)
    fireEvent.click(interrupteur) // la barre d'espace d'une case à cocher déclenche un clic
    expect(interrupteur.checked).toBe(true)
    const css = readFileSync(resolve(process.cwd(), 'src/parametres/carteYousign.css'), 'utf-8')
    expect(css).toContain('.par-interrupteur input:focus-visible+.par-switch{outline:3px solid var(--brand)')
    // Le libellé reste en gras, l'aide en normal
    expect(css).toContain('.par-interrupteur>span:last-child{display:flex;flex-direction:column;gap:2px;font-weight:700}')
    expect(css).toContain('.par-interrupteur .par-hint{font-weight:400}')
    expect(css).toContain('.par-carte .btn:focus-visible{outline:3px solid var(--brand)')
    expect(css).toContain('.par-champ .par-select,.par-heure{height:32px')
    expect(css).toContain('@media (max-width:760px){.par-grille,.par-grille-2{grid-template-columns:1fr}}')
  })
})

describe('Règles d’affichage (SCRUM-263)', () => {
  it('dates, heures, périodes et pastilles', () => {
    expect(heureLisible('9h00')).toBe('9 h 00')
    expect(jourLisible('2026-12-07')).toBe('Lundi 7 décembre')
    expect(joursDeLaPeriode(FEUILLES, 'passees', '2026-12-07').map((j) => j.date)).toEqual(['2026-12-04'])
    expect(joursDeLaPeriode(FEUILLES, 'avenir', '2026-12-07').map((j) => j.feuilles.length)).toEqual([2])
    expect(periodeParDefaut(FEUILLES, '2026-12-07')).toBe('aujourdhui')
    expect(periodeParDefaut(FEUILLES, '2026-12-06')).toBe('avenir')
    expect(periodeParDefaut([], '2026-12-06')).toBe('aujourdhui')
    expect(pastille(FEUILLES[3])).toEqual({ texte: 'À lancer', classe: 'em-p-attention' })
    expect(aideLancement(FEUILLES[4])).toBe('Ouverture le 08/12/2026, à partir de 8 h 45.')
    expect(aideLancement(FEUILLES[3])).toBe('')
  })
})

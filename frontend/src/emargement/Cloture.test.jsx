import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-271 (1/2) : « Clôturer la demi-journée » (confirmation avant l'heure de fin, RG-E19), feuille clôturée
// (automatiquement, RG-E20), commentaire d'une feuille non émargée (RG-E21), plus rien à faire après la clôture (RG-E22).
// API simulée.
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const ligne = (id, nom, autres = {}) => ({ id, nom, signature: null, sans_email: false, lien_envoye: false, statut: 'EN_ATTENTE',
  statut_libelle: 'En attente', depart: null, depart_libelle: '', ...autres })
const FEUILLE = (statut = 'EN_COURS', autres = {}) => ({
  id: 4, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30',
  lieu: 'En salle · Lyon', formateur: 'Nadia Benali', remplacant: false, statut, attendus: 2, signes: 1,
  formation: 'Excel intermédiaire', date_libelle: '07/12/2026', session_id: 5, horaires_modifies: false,
  organisme: { nom: 'Centre', nda: '', adresse: '' }, signature_formateur: null, modifications: [],
  modifiable: { apprenants: statut === 'EN_COURS' }, commentable: false, commentaire: '', cloture_auto: false,
  apprenants: [ligne(1, 'Paul Garnier', { signature: 'data:image/png;base64,S', signe_a: '9h04', statut: 'PRESENT',
    statut_libelle: 'Présent', heures_depart: ['10:00'] }), ligne(2, 'Inès Moreau')],
  ...autres,
})
const CONFIRMER = 'La demi-journée n’est pas finie (12 h 30). Clôturer quand même ? Les apprenants qui n’ont pas signé seront notés absents.'
const CLOTUREE = FEUILLE('CLOTUREE', { message: 'Demi-journée clôturée. 1 absent.', apprenants: [
  ligne(1, 'Paul Garnier', { signature: 'data:image/png;base64,S', signe_a: '9h04', statut: 'PRESENT', statut_libelle: 'Présent' }),
  ligne(2, 'Inès Moreau', { statut: 'ABSENT', statut_libelle: 'Absent' })] })

function simuler(routes) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    for (const [motif, reponse] of routes) if (motif.test(url)) return reponse(url, options)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const corps = (fetchMock, motif) => fetchMock.mock.calls.filter(([u]) => motif.test(u)).map(([, o]) => JSON.parse(o.body))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const afficher = (adresse) => render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)

describe('Clôturer la demi-journée (SCRUM-271, RG-E19)', () => {
  it('CA1 : avant l’heure de fin, la confirmation prévue ; « Annuler » ne clôture pas', async () => {
    const fetchMock = simuler([
      [/\/cloturer$/, () => ok({ code: 'CONFIRMATION_REQUISE', detail: CONFIRMER }, 409)],
      [/\/suivi$/, () => ok({})], [/\/emargement\/4\/$/, () => ok(FEUILLE())],
    ])
    afficher('/sessions/5/emargement/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Clôturer la demi-journée' }))
    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toContain(CONFIRMER)
    expect(screen.queryByText(CONFIRMER, { selector: '.sp-bandeau span' })).toBeNull() // pas dans le bandeau rouge
    fireEvent.click(within(alerte).getByRole('button', { name: 'Annuler' }))
    expect(screen.getByRole('button', { name: 'Clôturer la demi-journée' })).toBeTruthy()
    expect(corps(fetchMock, /\/cloturer$/)).toEqual([{ confirme: false }])
  })

  it('CA1, CA2 : « Clôturer quand même » : feuille clôturée, message, absents ; plus de bouton ni de départ', async () => {
    const fetchMock = simuler([
      [/\/cloturer$/, (u, o) => (JSON.parse(o.body).confirme ? ok(CLOTUREE) : ok({ code: 'CONFIRMATION_REQUISE', detail: CONFIRMER }, 409))],
      [/\/suivi$/, () => ok({})], [/\/emargement\/4\/$/, () => ok(FEUILLE())],
    ])
    afficher('/sessions/5/emargement/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Clôturer la demi-journée' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Clôturer quand même' }))
    expect(await screen.findByText('Demi-journée clôturée. 1 absent.')).toBeTruthy()
    expect(corps(fetchMock, /\/cloturer$/)).toEqual([{ confirme: false }, { confirme: true }])
    expect(screen.getByText('Absent').className).toContain('em-p-ko')
    expect(screen.getByText('Clôturé · 1/2')).toBeTruthy()
    // CA5 : plus rien à faire sur la feuille
    expect(screen.queryByRole('button', { name: /Clôturer|Départ|le lien|Ajouter un apprenant/ })).toBeNull()
  })

  it('sur l’écran du formateur ; après l’heure de fin, un seul clic', async () => {
    const fetchMock = simuler([
      [/\/cloturer$/, () => ok({ ...CLOTUREE, message: 'Demi-journée clôturée. 1 absent.' })],
      [/\/qr$/, () => ok({ jeton: 'qr', renouveler_dans: 5, fin: '12h30', signature_possible: false })],
      [/\/suivi$/, () => ok({})], [/\/feuilles\/4\/$/, () => ok(FEUILLE())],
    ])
    afficher('/emargement/formateur/lien-f/4')
    fireEvent.click(await screen.findByRole('button', { name: 'Clôturer la demi-journée' }))
    expect(await screen.findByText('Demi-journée clôturée. 1 absent.')).toBeTruthy()
    expect(screen.getByText(/^Demi-journée clôturée\. 1\/2 signés/)).toBeTruthy()
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/emargement/formateur/lien-f/feuilles/4/cloturer'))).toBe(true)
    expect(screen.queryByRole('img', { name: 'QR code à scanner pour signer sa présence' })).toBeNull()
  })

  it('CA3 : feuille clôturée automatiquement : la mention s’affiche', async () => {
    simuler([[/\/emargement\/4\/$/, () => ok({ ...CLOTUREE, message: undefined, cloture_auto: true })]])
    afficher('/sessions/5/emargement/4')
    expect(await screen.findByText('Clôturée automatiquement, 30 minutes après l’heure de fin.')).toBeTruthy()
  })
})

describe('Feuille non émargée : commentaire du gestionnaire (SCRUM-271, RG-E21)', () => {
  it('CA4 : seule action possible : le commentaire, enregistré', async () => {
    const fetchMock = simuler([
      [/\/commentaire$/, (u, o) => ok({ ...FEUILLE('NON_EMARGEE', { commentable: true, modifiable: {} }),
        commentaire: JSON.parse(o.body).commentaire, commentaire_par: 'Camille Leroy', commentaire_le: '2026-12-07T17:30:00+01:00',
        message: 'Commentaire enregistré.' })],
      [/\/emargement\/4\/$/, () => ok(FEUILLE('NON_EMARGEE', { commentable: true, modifiable: {}, signes: 0,
        apprenants: [ligne(1, 'Paul Garnier', { statut: null, statut_libelle: '' })] }))],
    ])
    afficher('/sessions/5/emargement/4')
    expect(await screen.findByText('Non émargé')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Clôturer|Départ|le lien|Ajouter un apprenant|Modifier/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('Votre commentaire'), { target: { value: 'Formateur malade, séance reportée.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le commentaire' }))
    expect(await screen.findByText('Commentaire enregistré.')).toBeTruthy()
    expect(corps(fetchMock, /\/commentaire$/)).toEqual([{ commentaire: 'Formateur malade, séance reportée.' }])
    await waitFor(() => expect(screen.getByText(/^Par Camille Leroy/)).toBeTruthy())
  })

  it('sur une feuille en cours : pas de commentaire', async () => {
    simuler([[/\/suivi$/, () => ok({})], [/\/emargement\/4\/$/, () => ok(FEUILLE())]])
    afficher('/sessions/5/emargement/4')
    await screen.findByRole('button', { name: 'Clôturer la demi-journée' })
    expect(screen.queryByLabelText('Votre commentaire')).toBeNull()
  })
})

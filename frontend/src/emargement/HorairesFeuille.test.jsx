import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { OngletPlanning } from '../sessions/OngletPlanning'
import { erreursHoraires } from './reglesHoraires'

// SCRUM-267 (PR 2, RG-E50) : « Modifier horaires et lieu » d'une demi-journée : contrôles, e-mail (case cochée par
// défaut), message sur la feuille, feuille lancée sans le bouton, Planning matin / après-midi.
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const feuille = (statut, autres = {}) => ({
  id: 4, date: '2026-12-07', periode: 'APRES_MIDI', periode_libelle: 'Après-midi', heure_debut: '13h30', heure_fin: '17h00',
  lieu: 'En salle · Lyon', formateur: 'Nadia Benali', remplacant: false, statut, attendus: 1, signes: 0,
  formation: 'Excel intermédiaire', date_libelle: '07/12/2026', session_id: 5, horaires_modifies: false,
  organisme: { nom: 'Centre', nda: '', adresse: 'Lyon' }, apprenants: [{ id: 1, nom: 'Paul Garnier', signature: null }],
  signature_formateur: null, modifications: [],
  modifiable: { apprenants: true, formateur: statut !== 'EN_COURS', modele: statut !== 'EN_COURS', horaires: statut !== 'EN_COURS' },
  modele: { source: 'DEFAUT', nom: 'Feuille d’émargement (Documents types)' }, modeles_formation: [],
  horaires_lieu: { modalite: 'PRESENTIEL', salle: 'Lyon', lien_classe_virtuelle: '', heure_debut_saisie: '13:30', heure_fin_saisie: '17:00' },
  ...autres,
})
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend(depart, reponseHoraires) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/horaires')) return reponseHoraires(JSON.parse(options.body))
    if (url.endsWith('/sessions/5/emargement/4/')) return ok(depart)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher() {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5/emargement/4'] })} />)
}
async function ouvrir() {
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier horaires et lieu' }))
  return screen.getByRole('dialog', { name: 'Modifier horaires et lieu' })
}

describe('Modifier horaires et lieu (SCRUM-267, RG-E50)', () => {
  it('CA8 : contrôles avant l’envoi : fin avant le début, salle vide, lien vide', () => {
    const base = { heure_debut: '14:00', heure_fin: '17:00', modalite: 'PRESENTIEL', salle: 'Lyon', lien_classe_virtuelle: '' }
    expect(erreursHoraires(base)).toEqual({})
    expect(erreursHoraires({ ...base, heure_fin: '13:00' }).heure_fin).toBe('L’heure de fin doit être après l’heure de début.')
    expect(erreursHoraires({ ...base, heure_fin: '14:00' }).heure_fin).toBeTruthy()
    expect(erreursHoraires({ ...base, heure_debut: '', heure_fin: '' })).toEqual({
      heure_debut: 'Indiquez l’heure de début.', heure_fin: 'Indiquez l’heure de fin.' })
    expect(erreursHoraires({ ...base, salle: ' ' }).salle).toBe('Indiquez la salle et l’adresse.')
    expect(erreursHoraires({ ...base, modalite: 'DISTANCIEL', salle: '' })).toEqual({ lien: 'Indiquez le lien de la classe virtuelle.' })
    expect(erreursHoraires({ ...base, modalite: 'MIXTE', salle: '' })).toEqual({
      salle: 'Indiquez la salle et l’adresse.', lien: 'Indiquez le lien de la classe virtuelle.' })
  })

  it('CA8 : la fenêtre refuse une fin avant le début sans rien envoyer', async () => {
    const fetchMock = simulerBackend(feuille('A_VENIR'), () => ok({}))
    afficher()
    const fenetre = await ouvrir()
    expect(within(fenetre).getByLabelText('Début').value).toBe('13:30')
    fireEvent.change(within(fenetre).getByLabelText('Fin'), { target: { value: '12:00' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('L’heure de fin doit être après l’heure de début.')
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/horaires'))).toBe(false)
  })

  it('À distance : salle remplacée par le lien ; refus du serveur affiché dans la fenêtre', async () => {
    simulerBackend(feuille('A_VENIR'), () => ok({ code: 'LIEN_INVALIDE', detail: 'Le lien de la classe virtuelle doit commencer par https://' }, 400))
    afficher()
    const fenetre = await ouvrir()
    fireEvent.click(within(fenetre).getByLabelText('À distance'))
    expect(within(fenetre).queryByLabelText('Salle et adresse')).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Indiquez le lien de la classe virtuelle.')
    fireEvent.change(within(fenetre).getByLabelText('Lien de la classe virtuelle'), { target: { value: 'visio' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(fenetre).findByText(/doit commencer par https/))).toBeTruthy()
  })

  it('CA9, CA10 : enregistrement : e-mail coché par défaut, message et mention sur la feuille', async () => {
    let envoye
    const fetchMock = simulerBackend(feuille('A_VENIR'), (corps) => {
      envoye = corps
      return ok({ ...feuille('A_VENIR'), heure_debut: '14h00', horaires_modifies: true,
        message: 'Horaires ou lieu modifiés pour cette demi-journée. 2 e-mails envoyés.' })
    })
    afficher()
    const fenetre = await ouvrir()
    expect(within(fenetre).getByLabelText('Prévenir les apprenants et le formateur par e-mail').checked).toBe(true)
    fireEvent.change(within(fenetre).getByLabelText('Début'), { target: { value: '14:00' } })
    fireEvent.click(within(fenetre).getByLabelText('En salle ou à distance'))
    fireEvent.change(within(fenetre).getByLabelText('Lien de la classe virtuelle'), { target: { value: ' https://visio.exemple.fr/s ' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Horaires ou lieu modifiés pour cette demi-journée. 2 e-mails envoyés.')).toBeTruthy()
    expect(envoye).toEqual({ heure_debut: '14:00', heure_fin: '17:00', modalite: 'MIXTE', salle: 'Lyon',
      lien_classe_virtuelle: 'https://visio.exemple.fr/s', prevenir: true })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('Horaires ou lieu modifiés pour cette demi-journée')).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([u]) => u.endsWith('/horaires'))).toHaveLength(1)
  })

  it('Case décochée : prevenir à false', async () => {
    let envoye
    simulerBackend(feuille('A_LANCER'), (corps) => { envoye = corps; return ok({ ...feuille('A_LANCER'), message: 'ok' }) })
    afficher()
    const fenetre = await ouvrir()
    fireEvent.change(within(fenetre).getByLabelText('Fin'), { target: { value: '17:30' } })
    fireEvent.click(within(fenetre).getByLabelText('Prévenir les apprenants et le formateur par e-mail'))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(envoye?.prevenir).toBe(false))
  })

  it('CA11 : feuille lancée : pas de « Modifier horaires et lieu »', async () => {
    simulerBackend(feuille('EN_COURS', { horaires_modifies: true }), () => ok({}))
    afficher()
    expect(await screen.findByText('Horaires ou lieu modifiés pour cette demi-journée')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Modifier horaires et lieu' })).toBeNull()
  })
})

describe('Planning : matin et après-midi de chaque jour (SCRUM-267, CA9)', () => {
  it('horaires lus sur les feuilles, « Modifié » et lieu sur la demi-journée modifiée', () => {
    const session = {
      date_debut: '2026-12-07', date_fin: '2026-12-07', heure_debut: null, heure_fin: null, modalite: 'PRESENTIEL',
      lieu: 'Lyon', formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Benali' }], nombre_apprenants: 2,
      demi_journees: [
        { date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30', lieu: 'En salle · Lyon', modifiee: false },
        { date: '2026-12-07', periode: 'APRES_MIDI', periode_libelle: 'Après-midi', heure_debut: '14h00', heure_fin: '17h30',
          lieu: 'À distance (classe virtuelle)', modifiee: true },
      ],
    }
    render(<OngletPlanning session={session} aujourdhui="2026-12-01" />)
    const [matin, apresMidi] = within(screen.getByRole('list', { name: 'Demi-journées' })).getAllByRole('listitem')
    expect(matin.textContent).toBe('Matin9h00 – 12h30')
    expect(apresMidi.textContent).toBe('Après-midi14h00 – 17h30ModifiéÀ distance (classe virtuelle)')
  })
})

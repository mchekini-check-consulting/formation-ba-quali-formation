import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { msgPlacesInscrits, refusModification, verifierModification } from './regleModification'

// SCRUM-36 « Modifier une session » : fiche (GET /sessions/5/), liste des sessions et formations simulées ; PUT simulé
const FICHE = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', heure_debut: null,
  heure_fin: null, modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8,
  formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 3, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const LIGNE = {
  id: 5, formation: 1, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05',
  duree_heures: '21.00', modalite: 'PRESENTIEL', lieu: 'Lyon', lien_classe_virtuelle: '', nombre_places: 8,
  nombre_apprenants: 3, formateurs_noms: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }],
}
const FORMATIONS = [
  { id: 1, intitule: 'Excel avancé', duree_heures: '14.00', modalite: 'PRESENTIEL' },
  { id: 2, intitule: 'Word', duree_heures: '7.00', modalite: 'DISTANCIEL' },
]
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

// reponsePut(corps) : réponse du PUT ; par défaut, la fiche avec les nouvelles valeurs
function simulerBackend(reponsePut) {
  const fetchMock = vi.fn(async (url, options) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/') && options?.method === 'PUT') {
      const corps = JSON.parse(options.body)
      if (reponsePut) return reponsePut(corps)
      const jours = (new Date(corps.date_fin) - new Date(corps.date_debut)) / 86400000 + 1
      return ok({ ...FICHE, date_debut: corps.date_debut, date_fin: corps.date_fin, modalite: corps.modalite,
        lieu: corps.lieu, nombre_places: corps.nombre_places, nombre_jours: jours })
    }
    if (url.endsWith('/sessions/5/')) return ok(FICHE)
    if (url.endsWith('/sessions/')) return ok([LIGNE])
    if (url.endsWith('/formations/')) return ok(FORMATIONS)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirPanneau(reponsePut) {
  const fetchMock = simulerBackend(reponsePut)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier la session' }))
  const panneau = await screen.findByRole('dialog', { name: 'Modifier la session' })
  await within(panneau).findByLabelText(/Formation concernée/)
  return { fetchMock, panneau }
}
const champ = (panneau, libelle) => within(panneau).getByLabelText(new RegExp(libelle))
const saisir = (panneau, libelle, valeur) => fireEvent.change(champ(panneau, libelle), { target: { value: valeur } })
const puts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT')

describe('Modifier une session (SCRUM-36)', () => {
  it('CA1 : le bouton de l’en-tête ouvre le panneau pré-rempli avec les valeurs actuelles, sans formateurs ni apprenants', async () => {
    const { panneau } = await ouvrirPanneau()
    expect(champ(panneau, 'Formation concernée').value).toBe('1')
    expect(champ(panneau, 'Date de début').value).toBe('2026-12-03')
    expect(champ(panneau, 'Date de fin').value).toBe('2026-12-05')
    expect(champ(panneau, 'Durée').value).toBe('21')
    expect(champ(panneau, 'Modalité').value).toBe('PRESENTIEL')
    expect(champ(panneau, 'Lieu').value).toBe('Lyon')
    expect(champ(panneau, 'Nombre de places').value).toBe('8')
    expect(within(panneau).queryByText(/Formateur\(s\)/)).toBeNull()
    expect(within(panneau).queryByRole('list', { name: 'Étapes' })).toBeNull()
  })

  it('CA2 : enregistrer met à jour l’en-tête et le planning sans recharger, avec un message ; le PUT n’envoie ni formateurs ni apprenants', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    saisir(panneau, 'Date de début', '2026-12-10')
    saisir(panneau, 'Date de fin', '2026-12-13')
    saisir(panneau, 'Lieu', 'Paris')
    saisir(panneau, 'Nombre de places', '12')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect((await screen.findByRole('status')).textContent).toBe('La session « Excel avancé » du 10/12/2026 a été modifiée.')
    expect(screen.queryByRole('dialog')).toBeNull()
    const [[url, options]] = puts(fetchMock)
    expect(url).toMatch(/\/sessions\/5\/$/)
    expect(JSON.parse(options.body)).toEqual({ formation: 1, date_debut: '2026-12-10', date_fin: '2026-12-13', duree_heures: '21',
      modalite: 'PRESENTIEL', lieu: 'Paris', lien_classe_virtuelle: '', cofinancee_fse: false, nombre_places: 12 })
    // Bandeau et Aperçu relus (maquette H1 : plus de nombre de jours dans l'onglet Planning)
    expect(document.querySelector('.fs-infos').textContent).toContain('Du 10/12/2026 au 13/12/2026')
    expect(screen.getByText('Du 10/12/2026 au 13/12/2026 · 4 jours')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /Planning/ }))
    expect(screen.getByRole('heading', { name: /Planning/ }).textContent).toContain('4 jours')
    // Le message se ferme ; il disparaît aussi à la prochaine ouverture du panneau
    fireEvent.click(screen.getByRole('button', { name: 'Fermer le message' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(fetchMock.mock.calls.filter(([u]) => u.endsWith('/sessions/5/')).length).toBe(2) // GET initial + PUT, pas de rechargement
  })

  it('CA3 : moins de places que d’inscrits -> erreur sous le champ, rien n’est envoyé', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    saisir(panneau, 'Nombre de places', '2')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect(within(panneau).getByText("Le nombre de places ne peut pas être inférieur au nombre d'inscrits (3)")).toBeTruthy()
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('CA3 : refus du serveur (inscrits ajoutés entre-temps) -> même message sous le champ, panneau ouvert', async () => {
    const { panneau } = await ouvrirPanneau(() => ok({ code: 'PLACES_INSUFFISANTES',
      detail: "Le nombre de places ne peut pas être inférieur au nombre d'inscrits (4)" }, 400))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(panneau).findByText("Le nombre de places ne peut pas être inférieur au nombre d'inscrits (4)")).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Excel avancé')
  })

  it('CA4 : date de fin avant la date de début -> message de la création, rien n’est envoyé', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    saisir(panneau, 'Date de fin', '2026-12-01')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect(within(panneau).getByText('La date de fin doit être postérieure ou égale à la date de début.')).toBeTruthy()
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('champ obligatoire vidé -> message de la création ; il disparaît quand on corrige', async () => {
    const { panneau } = await ouvrirPanneau()
    saisir(panneau, 'Lieu', '  ')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect(within(panneau).getByText('Ce champ est obligatoire.')).toBeTruthy()
    saisir(panneau, 'Lieu', 'Paris')
    expect(within(panneau).queryByText('Ce champ est obligatoire.')).toBeNull()
  })

  it('CA5 : présentiel -> distanciel : le lieu est remplacé par le lien de classe virtuelle', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    saisir(panneau, 'Modalité', 'DISTANCIEL')
    expect(within(panneau).queryByLabelText(/^Lieu/)).toBeNull()
    saisir(panneau, 'Lien de la classe virtuelle', 'https://visio.exemple.fr/x')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    await screen.findByRole('status')
    expect(JSON.parse(puts(fetchMock)[0][1].body)).toMatchObject({ modalite: 'DISTANCIEL', lieu: '', lien_classe_virtuelle: 'https://visio.exemple.fr/x' })
  })

  it('CA6 : « Annuler » ferme le panneau sans rien envoyer ni modifier', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    saisir(panneau, 'Nombre de places', '20')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts(fetchMock)).toHaveLength(0)
    expect(document.querySelector('.fs-info-inscrits').textContent).toBe('3 / 8 inscrits')
  })

  it('erreur du serveur sans champ (session devenue introuvable) -> message dans le panneau', async () => {
    const { panneau } = await ouvrirPanneau(() => ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(panneau).findByRole('alert')).textContent).toContain('Session introuvable')
  })
})

describe('Règles du panneau « Modifier la session » (SCRUM-36)', () => {
  const valeurs = { formation: '1', debut: '2026-12-03', fin: '2026-12-05', duree: '21', places: '3', modalite: 'PRESENTIEL', lieu: 'Lyon', lien: '' }
  it('places = inscrits acceptées, places < inscrits refusées, autres règles de la création conservées', () => {
    expect(verifierModification(valeurs, 3)).toEqual({})
    expect(verifierModification({ ...valeurs, places: '2' }, 3)).toEqual({ places: msgPlacesInscrits(3) })
    expect(verifierModification({ ...valeurs, places: '0' }, 3)).toEqual({ places: 'Saisissez un nombre entier supérieur à 0.' })
  })
  it('refus du serveur : places, champs de l’étape 1, ou message', () => {
    expect(refusModification({ code: 'PLACES_INSUFFISANTES', message: 'm' })).toEqual({ champs: { places: 'm' } })
    expect(refusModification({ code: 'DATES_INVALIDES', message: 'd' })).toEqual({ champs: { fin: 'd' } })
    expect(refusModification({ code: 'VALIDATION', message: 'v', champs: { lieu: ['Ce champ est obligatoire.'] } }))
      .toEqual({ champs: { lieu: 'Ce champ est obligatoire.' } })
    expect(refusModification({ code: 'RESEAU', message: 'r' })).toEqual({ message: 'r' })
  })
})

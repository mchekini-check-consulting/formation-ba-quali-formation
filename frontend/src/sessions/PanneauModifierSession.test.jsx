import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { msgPlacesInscrits, refusModification, verifierModification } from './regleModification'

// SCRUM-36 « Modifier une session » : fiche (GET /sessions/5/), liste des sessions et formations simulées ; PUT simulé.
// SCRUM-294 : 3 étapes ; formateurs et apprenants actuels cochés (GET /sessions/5/formateurs/ et /apprenants/)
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
const NADIA = { id: 1, prenom: 'Nadia', nom: 'Haddad', email: 'nadia@exemple.fr' }
const PAUL = { id: 2, prenom: 'Paul', nom: 'Durand', email: 'paul@exemple.fr' }
const INSCRITS = [10, 11, 12].map((id) => ({ id, prenom: `Prénom${id}`, nom: `Nom${id}`, email: `a${id}@exemple.fr`, entreprise: '' }))
const AUTRES = [13, 14].map((id) => ({ id, prenom: `Prénom${id}`, nom: `Nom${id}`, email: `a${id}@exemple.fr`, entreprise: '' }))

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
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [NADIA] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ nombre_places: 8, apprenants: INSCRITS })
    if (url.endsWith('/formateurs/')) return ok([NADIA, PAUL])
    if (url.endsWith('/apprenants/')) return ok([...INSCRITS, ...AUTRES])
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
  it('CA1 : le bouton de l’en-tête ouvre le panneau pré-rempli avec les valeurs actuelles, en 3 étapes (SCRUM-294)', async () => {
    const { panneau } = await ouvrirPanneau()
    expect(champ(panneau, 'Formation concernée').value).toBe('1')
    expect(champ(panneau, 'Date de début').value).toBe('2026-12-03')
    expect(champ(panneau, 'Date de fin').value).toBe('2026-12-05')
    expect(champ(panneau, 'Durée').value).toBe('21')
    expect(champ(panneau, 'Modalité').value).toBe('PRESENTIEL')
    expect(champ(panneau, 'Lieu').value).toBe('Lyon')
    expect(champ(panneau, 'Nombre de places').value).toBe('8')
    expect(champ(panneau, 'Session cofinancée par le FSE\\+').checked).toBe(false) // SCRUM-294 (CA1) : case gardée ici
    expect(within(panneau).getByRole('list', { name: 'Étapes' }).textContent).toBe('1Informations2Formateurs3Apprenants')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Suivant' }))
    const formateurs = within(panneau).getByRole('list', { name: 'Formateurs' })
    expect(within(formateurs).getByRole('checkbox', { name: /Nadia Haddad/ }).checked).toBe(true)
    expect(within(formateurs).getByRole('checkbox', { name: /Paul Durand/ }).checked).toBe(false)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Suivant' }))
    expect(within(panneau).getByText('· 3 / 8 places')).toBeTruthy()
    expect(within(panneau).getAllByRole('checkbox').filter((c) => c.checked)).toHaveLength(3)
    expect(within(panneau).queryByRole('button', { name: /Créer/ })).toBeNull() // pas de création de fiche ici
  })

  it('CA2 : enregistrer met à jour l’en-tête et le planning sans recharger, avec un message ; formateurs et apprenants actuels envoyés', async () => {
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
      modalite: 'PRESENTIEL', lieu: 'Paris', lien_classe_virtuelle: '', cofinancee_fse: false, nombre_places: 12,
      formateurs: [1], apprenants: [10, 11, 12] })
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

describe('Modifier la session : formateurs et apprenants (SCRUM-294)', () => {
  const etape = (panneau, n) => { for (let i = 1; i < n; i += 1) fireEvent.click(within(panneau).getByRole('button', { name: 'Suivant' })) }
  const cocher = (panneau, nom) => fireEvent.click(within(panneau).getByRole('checkbox', { name: new RegExp(nom) }))
  const enregistrer = (panneau) => fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))

  it('CA6 : je remplace le formateur -> le PUT envoie le nouveau, les onglets sont relus', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    etape(panneau, 2)
    cocher(panneau, 'Paul Durand')
    cocher(panneau, 'Nadia Haddad')
    enregistrer(panneau)
    await screen.findByRole('status')
    expect(JSON.parse(puts(fetchMock)[0][1].body).formateurs).toEqual([2])
  })

  it('CA7 : j’en coche 2 de plus -> envoyés ; « Que doit recevoir … ? » pour chaque apprenant ajouté', async () => {
    const arrivee = (id) => ({ apprenant: { id, prenom: `Prénom${id}`, nom: `Nom${id}` }, plan: false, partis: [],
      a_envoyer: [{ id: 30 + id, nom: 'Convocation', date: '2026-12-01', heure: '09:00' }], a_venir: [] })
    const { fetchMock, panneau } = await ouvrirPanneau((corps) => ok({ ...FICHE, nombre_apprenants: corps.apprenants.length,
      arrivees: [arrivee(13), arrivee(14), { ...arrivee(15), a_envoyer: [] }] }))
    etape(panneau, 3)
    cocher(panneau, 'Prénom13 Nom13')
    cocher(panneau, 'Prénom14 Nom14')
    expect(within(panneau).getByText('· 5 / 8 places')).toBeTruthy()
    enregistrer(panneau)
    expect(await screen.findByRole('dialog', { name: /Prénom13 Nom13/ })).toBeTruthy()
    expect(JSON.parse(puts(fetchMock)[0][1].body).apprenants).toEqual([10, 11, 12, 13, 14])
    expect(document.querySelector('.fs-info-inscrits').textContent).toBe('5 / 8 inscrits')
  })

  it('CA8 : aucun formateur, aucun apprenant ou plus d’apprenants que de places -> enregistrement bloqué avec le message', async () => {
    const { fetchMock, panneau } = await ouvrirPanneau()
    etape(panneau, 2)
    cocher(panneau, 'Nadia Haddad')
    enregistrer(panneau)
    expect(within(panneau).getByRole('alert').textContent).toMatch(/formateur/)
    cocher(panneau, 'Nadia Haddad')
    etape(panneau, 2)
    for (const id of [10, 11, 12]) cocher(panneau, `Prénom${id} Nom${id}`)
    enregistrer(panneau)
    expect(within(panneau).getByRole('alert').textContent).toMatch(/apprenant/)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Précédent' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Précédent' }))
    saisir(panneau, 'Nombre de places', '1')
    etape(panneau, 3)
    for (const id of [10, 11]) cocher(panneau, `Prénom${id} Nom${id}`)
    expect(within(panneau).getByRole('alert').textContent).toMatch(/Trop d’apprenants/) // affiché dès la saisie, comme à la création
    enregistrer(panneau)
    // Retour à l'étape 1 : le nombre de places sous les inscrits cochés (règle de la SCRUM-36)
    expect(within(panneau).getByText("Le nombre de places ne peut pas être inférieur au nombre d'inscrits (2)")).toBeTruthy()
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('refus du serveur sur les personnes -> l’étape concernée avec le message', async () => {
    const { panneau } = await ouvrirPanneau(() => ok({ code: 'FORMATEUR_REQUIS', detail: 'Une session doit avoir au moins un formateur.' }, 400))
    enregistrer(panneau)
    expect(await within(panneau).findByText('Une session doit avoir au moins un formateur.')).toBeTruthy()
    expect(within(panneau).getByRole('list', { name: 'Formateurs' })).toBeTruthy()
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
    expect(refusModification({ code: 'PLACES_INSUFFISANTES', message: 'm' })).toEqual({ etape: 1, champs: { places: 'm' } })
    expect(refusModification({ code: 'DATES_INVALIDES', message: 'd' })).toEqual({ etape: 1, champs: { fin: 'd' } })
    expect(refusModification({ code: 'VALIDATION', message: 'v', champs: { lieu: ['Ce champ est obligatoire.'] } }))
      .toEqual({ etape: 1, champs: { lieu: 'Ce champ est obligatoire.' } })
    expect(refusModification({ code: 'RESEAU', message: 'r' })).toEqual({ etape: 3, message: 'r' })
    expect(refusModification({ code: 'FORMATEUR_REQUIS', message: 'f' })).toEqual({ etape: 2, message: 'f' }) // SCRUM-294
  })
})

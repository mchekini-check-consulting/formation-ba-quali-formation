import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { ajouterJours, dateChoisieApres, dateChoisieParVous, ecartJours, resumeDates } from './regleDecalage'

// SCRUM-198 « Décaler les envois quand les dates changent » (maquettes 198_1 et 198_2) : session du 18 au 20/01/2027,
// aujourd'hui 06/12/2026 10:00
const FICHE = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2027-01-18', date_fin: '2027-01-20', heure_debut: null,
  heure_fin: null, modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [],
  nombre_apprenants: 3, nombre_formateurs: 0, nombre_entreprises: 0, nombre_jours: 3,
}
const LIGNE = {
  id: 5, formation: 1, formation_intitule: 'Excel avancé', date_debut: '2027-01-18', date_fin: '2027-01-20',
  duree_heures: '21.00', modalite: 'PRESENTIEL', lieu: 'Lyon', lien_classe_virtuelle: '', nombre_places: 8, nombre_apprenants: 3,
}
const FORMATIONS = [{ id: 1, intitule: 'Excel avancé', duree_heures: '21.00', modalite: 'PRESENTIEL' }]
const APPRENANT = { categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 's@exemple.fr' }
const envoi = (id, nom, date, heure, conseillee, extra = {}) => ({
  id, code_plan: nom ? nom.toUpperCase() : '', nom_plan: nom, attente: 'DOCUMENT', date, heure, mode: 'AUTOMATIQUE',
  statut: 'PROGRAMME', motif_blocage: '', elements: [], destinataires: [APPRENANT],
  date_conseillee: conseillee?.[0] ?? null, heure_conseillee: conseillee?.[1] ?? null, date_choisie: false, ...extra,
})
const ENVOIS = [
  // date choisie à la main, qui tombera dans le passé
  envoi(1, 'Analyse du besoin', '2026-12-19', '09:00', ['2026-12-19', '09:00'], { attente: 'QUESTIONNAIRE', date_choisie: true }),
  envoi(2, 'Convocation', '2027-01-08', '10:00', ['2027-01-11', '09:00'], { date_choisie: true }), // date changée à la main
  // reporté automatiquement par le plan type (date conseillée dépassée) : pas un choix
  envoi(6, 'Programme', '2027-01-10', '09:00', ['2027-01-05', '09:00']),
  envoi(3, '', '2027-01-13', '09:00', null, { elements: [{ type: 'FICHIER', reference: '4', nom: 'Livret d’accueil' }],
    date_choisie: true }), // envoi créé à la main
  envoi(4, 'Satisfaction à chaud', '2027-01-20', '16:30', ['2027-01-20', '16:30'], { mode: 'RAPPEL' }),
  envoi(5, 'Devis', '2026-12-01', '09:00', ['2026-12-01', '09:00'], { statut: 'ENVOYE' }),
]
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend(envois = ENVOIS) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/') && options.method === 'PUT') {
      const corps = JSON.parse(options.body)
      return ok({ ...FICHE, date_debut: corps.date_debut, date_fin: corps.date_fin })
    }
    if (url.endsWith('/sessions/5/')) return ok(FICHE)
    if (url.endsWith('/sessions/5/envois/decaler')) return ok({ envois })
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    // SCRUM-294 : étapes Formateurs et Apprenants de « Modifier la session »
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad', email: 'n@exemple.fr' }] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ nombre_places: 8, apprenants: [{ id: 10, prenom: 'Lucie', nom: 'Bernard', email: 'l@exemple.fr' }] })
    if (url.endsWith('/sessions/')) return ok([LIGNE])
    if (url.endsWith('/formations/')) return ok(FORMATIONS)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// Change les dates dans « Modifier la session », enregistre et rend la fenêtre de décalage (ou null)
async function changerDates(debut, fin, envois) {
  const fetchMock = simulerBackend(envois)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier la session' }))
  const panneau = await screen.findByRole('dialog', { name: 'Modifier la session' })
  await within(panneau).findByLabelText(/Formation concernée/)
  fireEvent.change(within(panneau).getByLabelText(/Date de début/), { target: { value: debut } })
  fireEvent.change(within(panneau).getByLabelText(/Date de fin/), { target: { value: fin } })
  fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
  await screen.findByRole('status')
  return { fetchMock, fenetre: await screen.findByRole('dialog', { name: 'Décaler les envois de la session ?' }).catch(() => null) }
}
const decalages = (fetchMock) => fetchMock.mock.calls.filter(([url]) => url.endsWith('/envois/decaler'))
  .map(([, o]) => JSON.parse(o.body))
const noms = (fenetre) => within(fenetre).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))

describe('Décaler les envois quand les dates changent (SCRUM-198)', () => {
  it('CA1 : début avancé de 7 jours -> seuls les envois avant la formation, à -7 jours, même heure', async () => {
    const { fenetre } = await changerDates('2027-01-11', '2027-01-20')
    expect(noms(fenetre)).toEqual(['Décaler Analyse du besoin', 'Décaler Convocation', 'Décaler Programme', 'Décaler Livret d’accueil'])
    expect(within(fenetre).getByText(/Début : 18\/01 → 11\/01 \(−7 jours\) · Fin : 20\/01 \(inchangé\)/)).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Changer la date de Analyse du besoin : 12/12/2026 à 09:00' })).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Changer la date de Convocation : 01/01/2027 à 10:00' })).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Décaler 4 envois' })).toBeTruthy()
  })

  it('CA2 et CA3 : fin prolongée de 2 jours -> seuls les envois pendant et après, à +2 jours ; « Décaler » enregistre', async () => {
    const { fetchMock, fenetre } = await changerDates('2027-01-18', '2027-01-22')
    expect(noms(fenetre)).toEqual(['Décaler Satisfaction à chaud'])
    expect(within(fenetre).getByText('Décalé')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Décaler 1 envoi' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('1 envoi a été décalé.'))
    expect(decalages(fetchMock)).toEqual([{ envois: [{ id: 4, date: '2027-01-22', heure: '16:30', date_choisie: false }] }])
  })

  it('CA3 : « Ne rien décaler » -> aucun envoi ne bouge ; seuls les envois cochés sont décalés', async () => {
    const { fetchMock, fenetre } = await changerDates('2027-01-11', '2027-01-20')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ne rien décaler' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Décaler les envois de la session ?' })).toBeNull())
    expect(decalages(fetchMock)).toEqual([{ envois: [] }])
  })

  it('CA4 et CA5 : dates choisies à la main ou passées signalées, alerte avant de décaler, ma date est enregistrée', async () => {
    const { fetchMock, fenetre } = await changerDates('2026-12-18', '2027-01-20') // début avancé de 31 jours
    expect(within(fenetre).getByText('1 date passée')).toBeTruthy()
    expect(within(fenetre).getByText('2 dates choisies par vous')).toBeTruthy()
    expect(within(fenetre).getByText('2 envois ont une date que vous aviez choisie vous-même.')).toBeTruthy()
    expect(within(fenetre).getByText('Passée (18/11) : demain')).toBeTruthy()
    // Convocation et l'envoi libre ; pas l'envoi reporté par le plan type ; l'analyse (passée) comptée une seule fois
    expect(within(fenetre).getAllByText('Date choisie par vous')).toHaveLength(2)
    expect(within(fenetre).getAllByText('Décalé')).toHaveLength(1) // Programme
    // Décocher l'envoi libre : il ne bouge pas
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: 'Décaler Livret d’accueil' }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Décaler 3 envois' }))
    const alerte = await screen.findByRole('dialog', { name: 'Vérifiez avant de décaler' })
    expect(within(alerte).getByText('1 date que vous aviez choisie va être modifiée')).toBeTruthy()
    expect(within(alerte).getByText('1 date est déjà passée : cet envoi partira demain, le 07/12 à 09:00')).toBeTruthy()
    expect(within(alerte).getAllByText('Analyse du besoin')).toHaveLength(1) // une seule fois dans l'alerte
    expect(within(alerte).queryByText('Programme')).toBeNull()
    fireEvent.click(within(alerte).getByRole('button', { name: /Changer la date de Convocation/ }))
    const date = await screen.findByRole('dialog', { name: 'Date d’envoi · Convocation' })
    fireEvent.change(within(date).getByLabelText('Date d’envoi'), { target: { value: '2026-12-20' } })
    fireEvent.change(within(date).getByLabelText('Heure d’envoi'), { target: { value: '11:00' } })
    fireEvent.click(within(date).getByRole('button', { name: 'Valider' }))
    fireEvent.click(within(alerte).getByRole('button', { name: 'Décaler quand même' }))
    await waitFor(() => expect(decalages(fetchMock)).toHaveLength(1))
    // Choix retenu : report automatique (faux), date choisie dans l'alerte (vrai), simple décalage (inchangé : faux)
    expect(decalages(fetchMock)[0]).toEqual({ envois: [
      { id: 1, date: '2026-12-07', heure: '09:00', date_choisie: false },
      { id: 2, date: '2026-12-20', heure: '11:00', date_choisie: true },
      { id: 6, date: '2026-12-10', heure: '09:00', date_choisie: false },
    ] })
  })

  it('CA6 : aucun envoi non parti -> pas de fenêtre', async () => {
    const { fenetre } = await changerDates('2027-01-11', '2027-01-20', [ENVOIS.find((e) => e.statut === 'ENVOYE')])
    expect(fenetre).toBeNull()
  })
})

describe('Règles du décalage (SCRUM-198)', () => {
  it('écart en jours, date décalée, résumé des dates', () => {
    expect(ecartJours('2027-01-18', '2026-12-18')).toBe(-31)
    expect(ajouterJours('2027-01-20', 2)).toBe('2027-01-22')
    expect(resumeDates({ debut: '2027-01-18', fin: '2027-01-20' }, { debut: '2027-01-18', fin: '2027-01-21' }))
      .toBe('Début : 18/01 (inchangé) · Fin : 20/01 → 21/01 (+1 jour).')
  })

  it('date choisie par vous : retenue sur l’envoi, pas déduite de la date conseillée', () => {
    expect(dateChoisieParVous(ENVOIS[1])).toBe(true)
    expect(dateChoisieParVous(ENVOIS[2])).toBe(false) // reporté automatiquement, date différente de la conseillée
    expect(dateChoisieParVous(envoi(9, 'Devis', '2027-01-01', '09:00', ['2027-01-01', '09:00']))).toBe(false)
  })

  it('choix retenu après décalage : choisi dans la fenêtre, reporté au lendemain ou inchangé', () => {
    const ligne = { choisie: true, passee: false, modifiee: false }
    expect(dateChoisieApres(ligne)).toBe(true)
    expect(dateChoisieApres({ ...ligne, passee: true })).toBe(false)
    expect(dateChoisieApres({ ...ligne, choisie: false, passee: true, modifiee: true })).toBe(true)
  })
})

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-177 « Afficher les envois programmés d'une session » : GET /sessions/<id>/envois/ simulé (le backend ne renvoie
// que les envois du centre connecté : CA6, vérifié côté backend par test_envois.py)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 1, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const apprenants = (n) => Array.from({ length: n }, (_, i) => ({ categorie: 'APPRENANT', id: i + 1, nom: `A${i}`, email: 'a@b.fr' }))
const VEILLE = {
  id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE',
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' },
    { type: 'DOCUMENT', reference: 'REGLEMENT', nom: 'Règlement intérieur' }],
  destinataires: [...apprenants(3), { categorie: 'FORMATEUR', id: 1, nom: 'Nadia Haddad', email: 'n@b.fr' }],
}
const PREMIER_JOUR = { ...VEILLE, id: 2, date: '2026-12-03', heure: '08:30', mode: 'RAPPEL',
  elements: [{ type: 'QUESTIONNAIRE', reference: '7', nom: 'Test de positionnement' }], destinataires: apprenants(3) }
const SURLENDEMAIN = { ...PREMIER_JOUR, id: 3, date: '2026-12-07', heure: '10:00',
  elements: [{ type: 'QUESTIONNAIRE', reference: '8', nom: 'Satisfaction à chaud' }] }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

// « Aujourd'hui » fixé au 20/11/2026 à Paris : les envois de décembre 2026 sont à venir
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrirOnglet(envois) {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/') && options.method === 'POST') {
      const corps = JSON.parse(options.body)
      return ok({ id: 99, ...corps, elements: [{ ...corps.elements[0], nom: 'Convocation' }],
        destinataires: [{ ...corps.destinataires[0], nom: 'Sophie Leroy', email: 's@b.fr' }] }, 201)
    }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    if (url.endsWith('/modeles/')) return ok({ modeles: [{ type: 'CONVOCATION', nom: 'Convocation' }] })
    if (url.includes('/formulaires/')) return ok({ formulaires: [] })
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/apprenants/')) {
      return ok({ apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 's@b.fr' }] })
    }
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [] })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  return screen.getByRole('tabpanel')
}
const carte = () => screen.getByRole('region', { name: /Envois programmés/ })
const partie = (titre) => within(carte()).getByRole('heading', { name: titre }).closest('li')
const lignes = (titre) => within(partie(titre)).queryAllByRole('listitem')

describe('Envois programmés de la session (SCRUM-177)', () => {
  it('CA1 : session sans envoi -> message « Aucun document envoyé ni programmé pour cette session. »', async () => {
    const panneau = await ouvrirOnglet([])
    expect(await within(panneau).findByText('Aucun document envoyé ni programmé pour cette session.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: /Envois programmés/ })).toBeNull()
  })

  it('CA3 : veille, premier jour et surlendemain placés dans « Avant », « Pendant », « Après », triés par date', async () => {
    const panneau = await ouvrirOnglet([SURLENDEMAIN, PREMIER_JOUR, VEILLE])
    expect(await within(panneau).findByRole('heading', { name: 'Envois programmés · 3 envois' })).toBeTruthy()
    expect(within(panneau).queryByText('Aucun document envoyé ni programmé pour cette session.')).toBeNull()
    expect(within(carte()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
      .toEqual(['Avant la formation', 'Pendant la formation · du 03/12 au 05/12', 'Après la formation'])
    expect(lignes('Avant la formation').map((l) => l.textContent))
      .toEqual(['02/12/2026 · 09:00J-1EnvoyerConvocation + Règlement intérieurApprenants (3) · Formateurs (1)Automatique'])
    expect(lignes('Pendant la formation · du 03/12 au 05/12').map((l) => l.textContent))
      .toEqual(['03/12/2026 · 08:301er jourEnvoyerTest de positionnementApprenants (3)Me le rappeler'])
    expect(lignes('Après la formation').map((l) => l.textContent))
      .toEqual(['07/12/2026 · 10:00J+2EnvoyerSatisfaction à chaudApprenants (3)Me le rappeler'])
  })

  it('CA4 : envoi avec plusieurs documents -> une seule ligne « Convocation + Règlement intérieur »', async () => {
    await ouvrirOnglet([VEILLE])
    await screen.findByRole('heading', { name: 'Envois programmés · 1 envoi' })
    expect(lignes('Avant la formation')).toHaveLength(1)
    expect(partie('Avant la formation').querySelector('.fe-quoi').textContent).toBe('Convocation + Règlement intérieur')
  })

  it('CA5 : partie sans envoi affichée avec « Aucun envoi prévu. » ; les deux boutons restent en place', async () => {
    await ouvrirOnglet([VEILLE])
    await screen.findByRole('heading', { name: 'Envois programmés · 1 envoi' })
    for (const titre of ['Pendant la formation · du 03/12 au 05/12', 'Après la formation']) {
      expect(within(partie(titre)).getByText('Aucun envoi prévu.')).toBeTruthy()
    }
    expect(screen.getByRole('button', { name: 'Voir les repères Qualiopi' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '+ Ajouter un document' })).toBeTruthy()
  })

  it('CA2 : envoi programmé depuis le panneau -> il apparaît aussitôt sur la frise, le compteur augmente', async () => {
    await ouvrirOnglet([VEILLE])
    await screen.findByRole('heading', { name: 'Envois programmés · 1 envoi' })
    const lectures = fetch.mock.calls.filter(([u, o]) => u.endsWith('/envois/') && !o?.method).length
    fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un document' }))
    const panneau = await screen.findByRole('dialog', { name: 'Ajouter un envoi' })
    fireEvent.change(await within(panneau).findByRole('searchbox', { name: /document ou un questionnaire/ }), { target: { value: 'conv' } })
    fireEvent.click(within(panneau).getByRole('button', { name: /^Convocation/ }))
    fireEvent.click(within(panneau).getByRole('checkbox', { name: /^Apprenants/ }))
    fireEvent.click(within(within(panneau).getByRole('list', { name: 'Apprenants' })).getByRole('checkbox'))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Dernier jour' }))
    fireEvent.click(within(panneau).getByRole('radio', { name: 'Automatique' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    expect(await screen.findByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ajouter un envoi' })).toBeNull())
    expect(lignes('Pendant la formation · du 03/12 au 05/12').map((l) => l.textContent))
      .toEqual(['05/12/2026 · 09:00Dernier jourEnvoyerConvocationApprenants (1)Automatique'])
    // Sans recharger : la liste n'est pas relue
    expect(fetch.mock.calls.filter(([u, o]) => u.endsWith('/envois/') && !o?.method)).toHaveLength(lectures)
  })

  it('erreur de lecture des envois : message d’erreur de chargement, boutons toujours là', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (url.endsWith('/sessions/5/')) return ok(EXCEL)
      return ok({}, 500)
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
    await waitFor(() => expect(screen.queryByText('Chargement des envois…')).toBeNull())
    expect(screen.queryByText('Aucun document envoyé ni programmé pour cette session.')).toBeNull()
    expect(screen.getByRole('button', { name: '+ Ajouter un document' })).toBeTruthy()
  })
})

describe('Envoi parti ou non envoyé (SCRUM-175)', () => {
  const carteChargee = () => screen.findByRole('region', { name: /Envois programmés/ })

  it('critère 1 : envoi parti -> « Envoyé le 02/12 à 09 h 00 », sans stylo ni corbeille', async () => {
    await ouvrirOnglet([{ ...VEILLE, statut: 'ENVOYE', depart: { date: '2026-12-02', heure: '09:00' } }])
    const ligne = (await within(await carteChargee()).findByText('Envoyé le 02/12 à 09 h 00')).closest('li')
    expect(within(ligne).queryByRole('button', { name: /Modifier l’envoi/ })).toBeNull()
    expect(within(ligne).queryByRole('button', { name: /Supprimer l’envoi/ })).toBeNull()
  })

  it('décision BA : « Non envoyé : <raison> », stylo et corbeille gardés pour reprogrammer', async () => {
    await ouvrirOnglet([{ ...VEILLE, statut: 'NON_ENVOYE', depart: { date: '2026-12-02', heure: '09:00' },
      motif_non_envoi: 'Adresse e-mail du centre non renseignée dans Paramètres.' }])
    const ligne = (await within(await carteChargee())
      .findByText('Non envoyé : Adresse e-mail du centre non renseignée dans Paramètres.')).closest('li')
    expect(within(ligne).getByRole('button', { name: /Modifier l’envoi/ })).toBeTruthy()
    expect(within(ligne).getByRole('button', { name: /Supprimer l’envoi/ })).toBeTruthy()
  })

  it('envoi programmé : pas d’état affiché', async () => {
    await ouvrirOnglet([{ ...VEILLE, statut: 'PROGRAMME', depart: null }])
    await within(await carteChargee()).findByRole('button', { name: /Modifier l’envoi/ })
    expect(within(carte()).queryByText(/Envoyé le|Non envoyé/)).toBeNull()
  })
})

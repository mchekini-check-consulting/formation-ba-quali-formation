import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-173 « Modifier ou supprimer un envoi programmé » : backend simulé (le backend refuse un envoi d'un autre centre :
// CA6, vérifié côté backend par test_envois.py)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 2, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const VEILLE = {
  id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE',
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' },
    { type: 'DOCUMENT', reference: 'REGLEMENT', nom: 'Règlement intérieur' }],
  destinataires: [{ categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 'ancienne@exemple.fr' },
    { categorie: 'FORMATEUR', id: 1, nom: 'Nadia Haddad', email: 'nadia@exemple.fr' }],
}
const AUTRE = { ...VEILLE, id: 2, date: '2026-12-07', heure: '10:00', mode: 'RAPPEL',
  elements: [{ type: 'DOCUMENT', reference: 'PROGRAMME', nom: 'Programme de la formation' }],
  destinataires: [{ categorie: 'APPRENANT', id: 12, nom: 'Paul Durand', email: 'p@exemple.fr' }] }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const NOMS = { CONVOCATION: 'Convocation', REGLEMENT: 'Règlement intérieur', 'origine-SAT': 'Satisfaction à chaud', PROGRAMME: 'Programme de la formation' }
// SCRUM-284 : envoi mixte d'avant la SCRUM-284 (rien ne change en base) : l'onglet Documents n'en affiche que ses documents
const MIXTE = { ...VEILLE, elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' },
  { type: 'QUESTIONNAIRE', reference: 'origine-SAT', nom: 'Satisfaction à chaud' }] }

// « Aujourd'hui » fixé au 20/11/2026 à Paris : les envois de décembre 2026 sont à venir
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrirOnglet(envois = [VEILLE, AUTRE]) {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/1/') && options.method === 'PUT') {
      const corps = JSON.parse(options.body)
      return ok({ id: 1, ...corps, elements: corps.elements.map((e) => ({ ...e, nom: NOMS[e.reference] })),
        destinataires: corps.destinataires.map((d) => ({ ...d, nom: 'x', email: 'x@b.fr' })) })
    }
    if (url.includes('/sessions/5/envois/') && options.method === 'DELETE') return { ok: true, status: 204, json: async () => { throw new Error('vide') } }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    if (url.endsWith('/modeles/')) {
      return ok({ modeles: [{ type: 'PROGRAMME', nom: 'Programme de la formation' }, { type: 'CONVOCATION', nom: 'Convocation' },
        { type: 'REGLEMENT', nom: 'Règlement intérieur' }] })
    }
    if (url.includes('/formulaires/')) return ok({ formulaires: [{ id: 'origine-SAT', nom: 'Satisfaction à chaud' }] })
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/apprenants/')) {
      return ok({ apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 'sophie@exemple.fr' },
        { id: 12, prenom: 'Paul', nom: 'Durand', email: 'p@exemple.fr' }] })
    }
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad', email: 'nadia@exemple.fr' }] })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  await screen.findByRole('heading', { name: 'Envois programmés · 2 envois' })
}
const carte = () => screen.getByRole('region', { name: /Envois programmés/ })
const lignes = (titre) => within(within(carte()).getByRole('heading', { name: titre }).closest('section')).queryAllByRole('listitem')
const appels = (methode) => fetch.mock.calls.filter(([, o]) => o?.method === methode)

async function ouvrirModification() {
  await ouvrirOnglet()
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’envoi du 02/12/2026 à 09:00' }))
  const panneau = await screen.findByRole('dialog', { name: 'Modifier l’envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  return panneau
}

describe('Modifier ou supprimer un envoi programmé (SCRUM-173)', () => {
  it('chaque envoi de la frise affiche un stylo et une corbeille', async () => {
    await ouvrirOnglet()
    expect(screen.getAllByRole('button', { name: /^Modifier l’envoi du/ })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: /^Supprimer l’envoi du/ })).toHaveLength(2)
  })

  it('CA1 : stylo -> panneau « Modifier l’envoi » avec les documents, destinataires, date, heure et mode de l’envoi', async () => {
    const panneau = await ouvrirModification()
    const choisis = within(panneau).getByRole('list', { name: 'Documents et questionnaires choisis' })
    expect(within(choisis).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['ConvocationDocument', 'Règlement intérieurDocument'])
    expect(within(panneau).getByRole('button', { name: '+ Ajouter un autre document' })).toBeTruthy()
    expect(within(panneau).getByRole('checkbox', { name: /^Apprenants/ }).checked).toBe(true)
    expect(within(panneau).getByRole('checkbox', { name: /^Formateurs/ }).checked).toBe(true)
    expect(within(panneau).getByRole('checkbox', { name: /^Entreprises/ }).checked).toBe(false)
    const apprenants = within(panneau).getByRole('list', { name: 'Apprenants' })
    expect(within(apprenants).getAllByRole('checkbox').map((c) => c.checked)).toEqual([true, false])
    expect(within(apprenants).getByText('sophie@exemple.fr')).toBeTruthy() // adresse à jour
    expect(within(panneau).getByLabelText('Date').value).toBe('2026-12-02')
    expect(within(panneau).getByLabelText('Heure').value).toBe('09:00')
    expect(within(panneau).getByRole('radio', { name: 'Automatique' }).checked).toBe(true)
    expect(within(panneau).getByRole('button', { name: 'Enregistrer' })).toBeTruthy()
    expect(within(panneau).queryByRole('button', { name: 'Programmer' })).toBeNull()
  })

  it('CA2 : date changée, « Enregistrer » -> l’envoi se déplace sur la frise, message de confirmation', async () => {
    const panneau = await ouvrirModification()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Dernier jour' }))
    fireEvent.click(within(panneau).getByRole('radio', { name: 'Me le rappeler' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modifier l’envoi' })).toBeNull())
    expect(JSON.parse(appels('PUT')[0][1].body)).toEqual({
      elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION' }, { type: 'DOCUMENT', reference: 'REGLEMENT' }],
      destinataires: [{ categorie: 'APPRENANT', id: 11 }, { categorie: 'FORMATEUR', id: 1 }],
      date: '2026-12-05', heure: '09:00', mode: 'RAPPEL',
    })
    expect(lignes('Avant la formation')).toHaveLength(0)
    expect(lignes('Pendant la formation · du 03/12 au 05/12')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('2 éléments modifiés, programmés le 05/12/2026 à 09:00 (rappel).')
  })

  it('CA3 : « Annuler » dans le panneau -> l’envoi reste inchangé', async () => {
    const panneau = await ouvrirModification()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Retirer Convocation' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog', { name: 'Modifier l’envoi' })).toBeNull()
    expect(appels('PUT')).toHaveLength(0)
    expect(lignes('Avant la formation')[0].querySelector('.te-noms').textContent).toBe('Convocation + Règlement intérieur')
  })

  it('en modification, le message d’étape incomplète dit « enregistrer »', async () => {
    const panneau = await ouvrirModification()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Retirer Convocation' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Retirer Règlement intérieur' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect(within(panneau).getByRole('alert').textContent).toBe('Complétez les 4 étapes avant d’enregistrer l’envoi.')
    expect(appels('PUT')).toHaveLength(0)
  })

  it('CA4 : corbeille, « Supprimer » -> l’envoi disparaît, le compteur baisse', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer l’envoi du 02/12/2026 à 09:00' }))
    const fenetre = screen.getByRole('dialog', { name: 'Supprimer cet envoi ?' })
    expect(within(fenetre).getByText('Convocation + Règlement intérieur · 02/12/2026 à 09:00')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByRole('heading', { name: 'Envois programmés · 1 envoi' })).toBeTruthy()
    expect(appels('DELETE')[0][0]).toMatch(/\/sessions\/5\/envois\/1\/$/)
    expect(lignes('Avant la formation')).toHaveLength(0)
    expect(screen.getByRole('status').textContent).toContain('Envoi supprimé.')
  })

  it('dernier envoi supprimé -> le message « aucun document » revient', async () => {
    await ouvrirOnglet()
    for (const nom of ['Supprimer l’envoi du 02/12/2026 à 09:00', 'Supprimer l’envoi du 07/12/2026 à 10:00']) {
      fireEvent.click(await screen.findByRole('button', { name: nom }))
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Supprimer cet envoi ?' })).getByRole('button', { name: 'Supprimer' }))
    }
    expect(await screen.findByText('Aucun envoi n’est prévu pour cette session')).toBeTruthy()
  })

  it('CA5 : corbeille, « Annuler » -> rien ne change', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer l’envoi du 02/12/2026 à 09:00' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Supprimer cet envoi ?' })).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog', { name: 'Supprimer cet envoi ?' })).toBeNull()
    expect(appels('DELETE')).toHaveLength(0)
    expect(screen.getByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
  })

  it('suppression refusée par le serveur : son message s’affiche, l’envoi reste', async () => {
    await ouvrirOnglet()
    fetch.mockImplementationOnce(async () => ok({ code: 'ENVOI_INTROUVABLE', detail: 'Envoi introuvable' }, 404))
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer l’envoi du 02/12/2026 à 09:00' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Supprimer cet envoi ?' })).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByText('Envoi introuvable')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
  })

  it('en modification aussi : date et heure passées -> message, « Enregistrer » n’enregistre rien', async () => {
    vi.setSystemTime(new Date('2026-12-03T12:00:00+01:00')) // l'envoi du 02/12 est passé
    const panneau = await ouvrirModification()
    expect(within(panneau).getByText('La date et l’heure de l’envoi doivent être à venir.')).toBeTruthy()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    expect(appels('PUT')).toHaveLength(0)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Dernier jour' })) // 05/12 à 09:00 : à venir
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(appels('PUT')).toHaveLength(1))
  })
})

describe('Envoi mixte existant dans l’onglet Documents (SCRUM-284)', () => {
  it('seuls ses documents sont affichés ; la corbeille ne retire que les documents, le questionnaire reste programmé', async () => {
    await ouvrirOnglet([MIXTE, AUTRE])
    expect(lignes('Avant la formation')[0].querySelector('.te-noms').textContent).toBe('Convocation')
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer l’envoi du 02/12/2026 à 09:00' }))
    const fenetre = screen.getByRole('dialog', { name: 'Retirer les documents de cet envoi ?' })
    expect(within(fenetre).getByText('Convocation · les questionnaires (Satisfaction à chaud) restent programmés le 02/12/2026 à 09:00')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Retirer' }))
    await waitFor(() => expect(appels('PUT')).toHaveLength(1))
    expect(JSON.parse(appels('PUT')[0][1].body).elements).toEqual([{ type: 'QUESTIONNAIRE', reference: 'origine-SAT' }])
    expect(await screen.findByText('Documents retirés de l’envoi. Les questionnaires seront envoyés comme prévu.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Envois programmés · 1 envoi' })).toBeTruthy()
  })

  it('le stylo ne modifie que les documents ; le questionnaire est gardé tel quel', async () => {
    await ouvrirOnglet([MIXTE, AUTRE])
    fireEvent.click(screen.getByRole('button', { name: 'Modifier l’envoi du 02/12/2026 à 09:00' }))
    const panneau = await screen.findByRole('dialog', { name: 'Modifier l’envoi' })
    await within(panneau).findByRole('heading', { name: /Quoi/ })
    expect(within(panneau).getByRole('note').textContent)
      .toBe('Cet envoi contient aussi : Satisfaction à chaud. La date, le mode et les destinataires s’appliquent aussi à ces questionnaires.')
    const choisis = within(panneau).getByRole('list', { name: 'Documents et questionnaires choisis' })
    expect(within(choisis).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['ConvocationDocument'])
  })
})


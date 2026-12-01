import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-171 « Choisir des documents dans mes modèles pour un envoi » : backend simulé. GET /modeles/ et /formulaires/ ne
// renvoient que la Bibliothèque du centre connecté (CA6 : vérifié côté backend par les tests des modèles et formulaires)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 1, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const MODELES = [
  { type: 'PROGRAMME', nom: 'Programme de la formation', statut: 'ORIGINE' },
  { type: 'CONVENTION', nom: 'Convention de formation', statut: 'PERSONNALISE' },
  { type: 'CONVOCATION', nom: 'Convocation', statut: 'IMPORTE' },
]
const FORMULAIRES = [
  { id: 'origine-SAT', code_origine: 'SAT', nom: 'Satisfaction à chaud', statut: 'ORIGINE' },
  { id: 9, code_origine: null, nom: 'Mon test de positionnement', statut: 'CREE' },
]
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirFenetre() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [] })
    if (url.endsWith('/modeles/')) return ok({ modeles: MODELES })
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: FORMULAIRES })
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ apprenants: [] })
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [] })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  fireEvent.click(await screen.findByRole('button', { name: '+ Ajouter un document' }))
  const panneau = await screen.findByRole('dialog', { name: 'Ajouter un envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
  return { panneau, fenetre: screen.getByRole('dialog', { name: 'Choisir dans mes modèles' }) }
}
const noms = (fenetre) => within(fenetre).queryAllByRole('checkbox').map((c) => c.closest('label').querySelector('b').textContent)
const choisis = (panneau) => {
  const liste = within(panneau).queryByRole('list', { name: 'Documents et questionnaires choisis' })
  return liste ? within(liste).getAllByRole('listitem').map((l) => l.textContent) : []
}

describe('Choisir dans mes modèles (SCRUM-171)', () => {
  it('CA1 : « Choisir dans mes modèles » -> fenêtre ouverte, onglet « Documents » actif, nombres dans les onglets', async () => {
    const { fenetre } = await ouvrirFenetre()
    expect(within(fenetre).getAllByRole('tab').map((t) => [t.textContent, t.getAttribute('aria-selected')]))
      .toEqual([['Documents 3', 'true'], ['Questionnaires 2', 'false']])
    // Documents regroupés par type, avec leur statut
    expect(within(fenetre).getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
      .toEqual(['Programme de la formation', 'Convention de formation', 'Convocation'])
    expect(within(fenetre).getByText('Personnalisé')).toBeTruthy()
    expect(within(fenetre).getByText('Mon document')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('tab', { name: /Questionnaires/ }))
    expect(within(fenetre).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Questionnaires fournis', 'Mes questionnaires'])
    expect(within(fenetre).getByText('Créé par vous')).toBeTruthy()
  })

  it('CA2 : « Filtrer par nom » -> seuls les éléments qui correspondent restent affichés', async () => {
    const { fenetre } = await ouvrirFenetre()
    fireEvent.change(within(fenetre).getByRole('searchbox', { name: 'Filtrer par nom' }), { target: { value: 'conv' } })
    expect(noms(fenetre)).toEqual(['Convention de formation', 'Convocation'])
    fireEvent.change(within(fenetre).getByRole('searchbox', { name: 'Filtrer par nom' }), { target: { value: 'zzz' } })
    expect(noms(fenetre)).toEqual([])
    expect(within(fenetre).getByText('Aucun élément ne correspond.')).toBeTruthy()
  })

  it('CA3 : un document et un questionnaire cochés, « Ajouter » -> les deux dans l’étape 1, panneau toujours ouvert', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Convocation/ }))
    fireEvent.click(within(fenetre).getByRole('tab', { name: /Questionnaires/ }))
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Satisfaction à chaud/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter (2)' }))
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Ajouter un envoi' })).toBeTruthy()
    expect(choisis(panneau)).toEqual(['ConvocationDocument', 'Satisfaction à chaudQuestionnaire'])
    expect(within(panneau).getByRole('heading', { name: /À qui/ })).toBeTruthy() // étape 2 visible
  })

  it('élément déjà dans l’étape 1 : coché, grisé, « Déjà ajouté », pas ajouté deux fois', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Convocation/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter (1)' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    const seconde = screen.getByRole('dialog', { name: 'Choisir dans mes modèles' })
    const deja = within(seconde).getByRole('checkbox', { name: /Convocation/ })
    expect([deja.checked, deja.disabled]).toEqual([true, true])
    expect(within(seconde).getByText('Déjà ajouté')).toBeTruthy()
    fireEvent.click(within(seconde).getByRole('checkbox', { name: /Programme/ }))
    fireEvent.click(within(seconde).getByRole('button', { name: 'Ajouter (1)' }))
    expect(choisis(panneau)).toEqual(['ConvocationDocument', 'Programme de la formationDocument'])
  })

  it('CA4 : rien de coché -> « Ajouter » désactivé', async () => {
    const { fenetre } = await ouvrirFenetre()
    expect(within(fenetre).getByRole('button', { name: 'Ajouter' }).disabled).toBe(true)
    const case1 = within(fenetre).getByRole('checkbox', { name: /Programme/ })
    fireEvent.click(case1)
    expect(within(fenetre).getByRole('button', { name: 'Ajouter (1)' }).disabled).toBe(false)
    fireEvent.click(case1)
    expect(within(fenetre).getByRole('button', { name: 'Ajouter' }).disabled).toBe(true)
  })

  it('CA5 : « Annuler » ou la croix -> fenêtre fermée, étape 1 inchangée, panneau ouvert ; Échap ne ferme que la fenêtre', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Programme/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    expect(choisis(panneau)).toEqual([])
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Choisir dans mes modèles' })).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Ajouter un envoi' })).toBeTruthy()
    expect(choisis(panneau)).toEqual([])
  })
})

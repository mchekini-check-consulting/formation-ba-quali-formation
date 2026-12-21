import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routes } from '../App'
import * as service from './service'

beforeEach(() => service.chargerExemples())
afterEach(cleanup)

// SCRUM-110 : la pop-up du bloc « Objectifs » de « Nouvelle formation » / « Modifier »
async function ouvrirObjectifs(adresse = '/formations/nouvelle?bloc=objectifs') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { level: 3, name: 'Objectifs pédagogiques' })
  return router
}
const nouvel = () => screen.getByLabelText('Nouvel objectif')
const ajouter = (texte, entree = false) => {
  fireEvent.change(nouvel(), { target: { value: texte } })
  if (entree) fireEvent.keyDown(nouvel(), { key: 'Enter' })
  else fireEvent.click(screen.getByRole('button', { name: 'Ajouter un objectif' }))
}
const lignes = () => within(screen.queryByRole('list', { name: 'Objectifs pédagogiques' }) || document.createElement('ul')).queryAllByRole('listitem')
  .map((li) => `${li.querySelector('.obj-l').textContent} ${li.querySelector('.obj-tx').firstChild.textContent}`)

describe('Bloc Objectifs pédagogiques (SCRUM-110)', () => {
  it('sans objectif : pastille « 0 objectif », cadre vide et conseil toujours visible', async () => {
    await ouvrirObjectifs()
    expect(screen.getByText('0 objectif')).toBeTruthy()
    expect(screen.getByText("Aucun objectif pour l'instant. Ajoutez-les un par un ci-dessous.")).toBeTruthy()
    expect(screen.getByText("Conseil : commencez par un verbe d'action (rédiger, expliquer, analyser, présenter…).")).toBeTruthy()
    expect(nouvel().placeholder).toBe('Ex. Rédiger une user story')
  })

  it('ajoute les objectifs un par un avec une lettre, au bouton ou avec Entrée ; un vide n’est pas ajouté (RG-110-1 à 3)', async () => {
    await ouvrirObjectifs()
    ajouter('rédiger une user story')
    ajouter('Prioriser le backlog', true)
    expect(nouvel().value).toBe('')
    ajouter('   ')
    expect(lignes()).toEqual(['A Rédiger une user story', 'B Prioriser le backlog'])
    expect(screen.getByText('2 objectifs')).toBeTruthy()
    expect(screen.getAllByText('Pas encore relié à une séquence')).toHaveLength(2)
    // Le bloc est complet dès 1 objectif (RG-110-9)
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(screen.getByRole('button', { name: 'Objectifs : complété' })).toBeTruthy()
  })

  it('refuse un doublon (« Cet objectif existe déjà ») sans vider la saisie (RG-110-3)', async () => {
    await ouvrirObjectifs()
    ajouter('Rédiger une user story')
    ajouter('  rédiger une USER  story')
    expect(screen.getByText('Cet objectif existe déjà.')).toBeTruthy()
    expect(lignes()).toHaveLength(1)
    expect(nouvel().value).toBe('  rédiger une USER  story')
  })

  it('conseille un verbe observable pour « comprendre », mais ajoute l’objectif (RG-110-5)', async () => {
    await ouvrirObjectifs()
    ajouter('comprendre le rôle du BA')
    expect(screen.getByText('« Comprendre » est difficile à évaluer. Préférez un verbe observable, par exemple identifier, expliquer, appliquer. L\'objectif a quand même été ajouté.')).toBeTruthy()
    expect(lignes()).toEqual(['A Comprendre le rôle du BA'])
    ajouter('Savoir-faire relationnel') // « savoir-faire » n'est pas le verbe « savoir »
    expect(screen.queryByText(/est difficile à évaluer/)).toBeNull()
  })

  it('modifie un objectif (Entrée ou « Enregistrer ») et garde ses liens avec les séquences (RG-110-4)', async () => {
    await ouvrirObjectifs('/formations/6/modifier?bloc=objectifs') // 3 objectifs, chacun relié à une séquence
    expect(lignes()).toEqual(['A Fixer des objectifs SMART', 'B Déléguer une tâche', 'C Conduire un entretien individuel'])
    expect(screen.getAllByText('Travaillé dans la séquence 1')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Modifier l’objectif B' }))
    const champ = screen.getByRole('textbox', { name: 'Modifier l’objectif B' })
    fireEvent.change(champ, { target: { value: 'Fixer des objectifs SMART' } })
    fireEvent.keyDown(champ, { key: 'Enter' })
    expect(screen.getByText('Cet objectif existe déjà.')).toBeTruthy()
    fireEvent.change(champ, { target: { value: 'déléguer et suivre une tâche' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(lignes()[1]).toBe('B Déléguer et suivre une tâche')
    expect(screen.getByText('Travaillé dans la séquence 2')).toBeTruthy()
    // « Annuler » ne change rien
    fireEvent.click(screen.getByRole('button', { name: 'Modifier l’objectif A' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier l’objectif A' }), { target: { value: 'Autre' } })
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    expect(lignes()[0]).toBe('A Fixer des objectifs SMART')
  })

  it('supprime un objectif : ses liens partent et les lettres suivantes se décalent (RG-110-2, RG-110-4)', async () => {
    const router = await ouvrirObjectifs('/formations/6/modifier?bloc=objectifs')
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer l’objectif A' }))
    expect(screen.getByText('Objectif A supprimé, ainsi que ses liens. Les lettres suivantes ont été décalées.')).toBeTruthy()
    expect(lignes()).toEqual(['A Déléguer une tâche', 'B Conduire un entretien individuel'])
    expect(screen.getByText('Travaillé dans la séquence 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer l’objectif B' }))
    expect(screen.getByText('Objectif B supprimé, ainsi que ses liens.')).toBeTruthy()
    // La séquence 1 n'est plus reliée ; enregistrée en brouillon, la séquence 2 garde « Déléguer une tâche »
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    const f = await service.obtenirFormation(6)
    expect(f.values.objectifs).toEqual(['Déléguer une tâche'])
    expect(f.values.modules.map((m) => m.objectifs)).toEqual([[], ['Déléguer une tâche'], []])
  })
})

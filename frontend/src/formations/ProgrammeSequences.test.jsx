import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routes } from '../App'
import * as service from './service'

beforeEach(() => service.chargerExemples())
afterEach(cleanup)

// Ouvre le programme d'une formation depuis la carte (« Programme non créé ») : /formations/:id/modifier?bloc=programme
async function ouvrirProgramme(id) {
  const router = createMemoryRouter(routes, { initialEntries: [`/formations/${id}/modifier?bloc=programme`] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Créer un programme' })
  return router
}
const champ = (seq, nom) => document.querySelector(`#seq-${seq} [data-mf="${nom}"]`)
const remplir = (seq, valeurs) => Object.entries(valeurs).forEach(([k, v]) => fireEvent.change(champ(seq, k), { target: { value: v } }))

describe('Programme et séquences', () => {
  it('s’ouvre dans une pop-up « Programme », sans les étapes des 3 parties', async () => {
    await ouvrirProgramme(4)
    expect(screen.getByRole('heading', { level: 2, name: 'Programme' })).toBeTruthy()
    expect(screen.queryByText('Informations de la formation')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Étapes' })).toBeNull()
    // Pas de pagination dans le programme : seulement « Terminer »
    expect(screen.queryByText(/Champ \d+ sur/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Suivant →' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Terminer' })).toBeTruthy()
  })

  it('propose la modalité selon celle de la formation et une case par objectif de la formation (RG20, RG-110-6)', async () => {
    await ouvrirProgramme(6) // Anglais professionnel : distanciel, programme existant
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une séquence' }))
    expect(champ(3, 'modalite').value).toBe('Distanciel synchrone (classe virtuelle)')
    const cases = within(document.querySelector('#seq-3')).getAllByRole('checkbox')
    expect(cases.map((c) => c.parentElement.textContent)).toEqual(['A · Fixer des objectifs SMART', 'B · Déléguer une tâche', 'C · Conduire un entretien individuel'])
    expect(cases.some((c) => c.checked)).toBe(false)
    expect(within(document.querySelector('#seq-3')).getByText('Aucun objectif relié')).toBeTruthy()
  })

  it('cocher des objectifs les affiche dans l’en-tête de la séquence (RG-110-6)', async () => {
    await ouvrirProgramme(6)
    const seq = document.querySelector('#seq-0')
    expect(within(seq).getByText('A · Fixer des objectifs SMART', { selector: '.obj-tag' })).toBeTruthy() // ancien « Objectif visé » repris
    fireEvent.click(within(seq).getByRole('checkbox', { name: 'C · Conduire un entretien individuel' }))
    expect(within(seq).getAllByText(/· /, { selector: '.obj-tag' }).map((t) => t.textContent)).toEqual(['A · Fixer des objectifs SMART', 'C · Conduire un entretien individuel'])
    fireEvent.click(within(seq).getByRole('checkbox', { name: 'A · Fixer des objectifs SMART' }))
    fireEvent.click(within(seq).getByRole('checkbox', { name: 'C · Conduire un entretien individuel' }))
    expect(within(seq).getByText('Aucun objectif relié')).toBeTruthy()
    expect(screen.getByText("La séquence 1 n'est reliée à aucun objectif.")).toBeTruthy()
    expect(screen.getByText("L'objectif A n'est travaillé dans aucune séquence.")).toBeTruthy()
  })

  it('contrôles du programme : alertes orange, puis message vert quand tout est relié (RG-110-7)', async () => {
    await ouvrirProgramme(6) // 3 séquences reliées à A, B et C ; 14 h sur 30 h
    expect(screen.getByText('Contrôles du programme')).toBeTruthy()
    const seq3 = within(document.querySelector('#seq-2'))
    fireEvent.click(seq3.getByRole('checkbox', { name: 'C · Conduire un entretien individuel' }))
    expect(screen.getByText("L'objectif C n'est travaillé dans aucune séquence.")).toBeTruthy()
    fireEvent.click(seq3.getByRole('checkbox', { name: 'C · Conduire un entretien individuel' }))
    expect(screen.queryByText(/L'objectif C/)).toBeNull()
    fireEvent.change(champ(2, 'duree'), { target: { value: '23' } })
    expect(screen.getByText('Chaque objectif est relié à au moins une séquence')).toBeTruthy()
    expect(screen.getByText('Durée totale : 30 h = durée de la formation')).toBeTruthy()
  })

  it('sans objectif : la séquence invite à en ajouter d’abord (RG-110-7)', async () => {
    await ouvrirProgramme(4) // SST : ni objectif ni programme
    expect(screen.getByText("Aucune séquence pour l'instant.")).toBeTruthy()
    expect(screen.getByText('Aucun objectif pédagogique saisi.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une séquence' }))
    expect(screen.getByText("Ajoutez d'abord des objectifs à la formation pour pouvoir les relier à cette séquence.")).toBeTruthy()
    expect(screen.getByText("La séquence 1 n'est reliée à aucun objectif.")).toBeTruthy()
  })

  it('avertit sans bloquer quand le total des heures diffère de la durée (RG21, SCRUM-310)', async () => {
    await ouvrirProgramme(6) // 14 h de séquences pour 30 h prévues
    expect(screen.getByText('La durée des séquences (14 h) ne correspond pas à la durée de la formation (30 h).')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('heading', { name: 'Créer un programme' })).toBeNull()
  })

  it('liste les champs manquants par séquence et les passe en rouge avec « Compléter » (RG18, RG22)', async () => {
    await ouvrirProgramme(4) // SST : pas de programme
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une séquence' }))
    remplir(0, { seq: 'Les gestes qui sauvent' })
    fireEvent.click(screen.getByRole('button', { name: 'Terminer' }))
    expect(await screen.findByRole('heading', { name: 'Le programme n’est pas complet' })).toBeTruthy()
    expect(screen.getByText('Contenu abordé · Durée · Méthodes et activités')).toBeTruthy() // objectifs facultatifs (RG-110-6)
    fireEvent.click(screen.getByRole('button', { name: 'Compléter le programme' }))
    await waitFor(() => expect(champ(0, 'duree').classList.contains('err')).toBe(true))
    expect(champ(0, 'seq').classList.contains('err')).toBe(false)
    expect(champ(0, 'supports')).toBeNull() // facultatif : jamais en rouge
  })

  it('« Quitter sans enregistrer le programme » ne garde pas les séquences incomplètes (RG22)', async () => {
    await ouvrirProgramme(4)
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une séquence' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Quitter sans enregistrer le programme' }))
    expect(screen.getByRole('button', { name: /Créer un programme/ }).textContent).toContain('Le déroulé de la formation')
  })

  it('une séquence complète rend le programme complet et la formation peut être enregistrée sans programme (RG16)', async () => {
    const router = await ouvrirProgramme(4)
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une séquence' }))
    remplir(0, { seq: 'Les gestes qui sauvent', duree: '14', modalite: 'Présentiel', contenu: 'Alerter, protéger, secourir', activites: 'Mises en situation' })
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(screen.getByRole('button', { name: /Créer un programme/ }).textContent).toContain('1 séquence · 14 h')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    expect((await service.obtenirFormation(4)).values.modules).toHaveLength(1)
  })
})

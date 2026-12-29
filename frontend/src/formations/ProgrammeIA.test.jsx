import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { oublierIaActive } from '../parametres/useIaActive'
import * as service from './service'
import { sequencesDepuisIa } from './serviceIA'

// SCRUM-310 « Proposer les séquences du programme reliées aux objectifs avec l'IA » : bouton de la fenêtre Programme,
// séquences proposées avec les blocs, « Valider le programme », pastille de la carte, contrôles de durée ;
// GET /organisme/parametres/, POST /formations/ia/proposition/ et /formations/ia/programme/ simulés
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const COMPTE = { id: 7, email: 'marie@centre.fr', prenom: 'Marie', nom: 'Arnaud', role: 'GESTIONNAIRE', organisme: { id: 3, raison_sociale: 'Centre' } }
const OBJECTIFS = ['Utiliser RECHERCHEX et SI', 'Créer un tableau croisé dynamique', 'Concevoir un graphique', 'Fiabiliser un fichier']
const seq = (titre, duree, objectifs) => ({ titre, duree_heures: duree, modalite: 'PRESENTIEL', contenu: `Contenu ${titre}`,
  methodes_activites: 'Exercices', supports: '', evaluation: 'Quiz', objectifs })
const SIX = [seq('Rappels', 1.5, [0]), seq('Fonctions', 2.5, [0]), seq('Validation des données', 1.5, [3]),
  seq('Tableaux croisés', 3.5, [1]), seq('Graphiques', 2, [2]), seq('Cas pratique final', 3, [0, 1, 2, 3])]
const BLOCS = { intitule: 'Excel – niveau intermédiaire', duree_heures: 14, modalite: null, objectifs: OBJECTIFS,
  valeurs: { public: ['Salariés'] }, sources: { intitule: 'PDF', objectifs: 'IA' }, blocs_proposes: ['public', 'objectifs'],
  nom_source: 'programme-excel.pdf', sequences: [] }
const AVEC_PROGRAMME = { ...BLOCS, sequences: SIX, blocs_proposes: ['public', 'objectifs', 'programme'] }

function simuler({ proposition = BLOCS, programme = () => ok({ sequences: SIX }) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/organisme/parametres/')) return ok({ identite: { ia_active: true } })
    if (url.includes('/formations/ia/proposition/')) return ok(proposition)
    if (url.includes('/formations/ia/programme/')) return programme(options)
    return ok(COMPTE)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrir() {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/formations/nouvelle'] })} />)
  await screen.findByRole('heading', { name: 'Informations de base' })
}
async function importer() {
  fireEvent.click(await screen.findByRole('button', { name: '✨ Importer un document' }))
  fireEvent.change(screen.getByTestId('ia-fichier'), { target: { files: [new File(['%PDF'], 'programme-excel.pdf')] } })
  fireEvent.click(screen.getByRole('button', { name: '✨ Remplir les blocs' }))
  await screen.findByText(/L’IA a préparé/)
}
const carte = () => document.querySelector('.prog-cta')
const ouvrirProgramme = () => { fireEvent.click(carte()); return screen.getByRole('dialog', { name: 'Programme' }) }
const controles = (fenetre) => [...fenetre.querySelectorAll('.seq-al')].map((p) => [p.className.replace('seq-al ', ''), p.textContent])

beforeEach(() => service.chargerExemples())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); oublierIaActive() })

describe('programme proposé avec les blocs (SCRUM-310)', () => {
  it('critères 1 et 3 : séquences violettes reliées aux objectifs, 14 h, « Valider le programme » : « ✓ 6 séquences »', async () => {
    simuler({ proposition: AVEC_PROGRAMME })
    await ouvrir()
    await importer()
    expect(screen.getByText('L’IA a préparé 2 blocs et le programme à partir de « programme-excel.pdf »')).toBeTruthy()
    expect(carte().textContent).toContain('✨ 6 séquences proposées · à relire')
    const fenetre = ouvrirProgramme()
    expect(within(fenetre).getByText('L’IA a découpé le programme de « programme-excel.pdf » en 6 séquences et les a reliées à vos objectifs.')).toBeTruthy()
    expect(fenetre.querySelectorAll('.seq.ia')).toHaveLength(6)
    expect([...fenetre.querySelectorAll('#seq-5 .obj-tag')].map((x) => x.textContent.slice(0, 1))).toEqual(['A', 'B', 'C', 'D'])
    expect(controles(fenetre)).toEqual([['ok', 'Chaque objectif est relié à au moins une séquence'], ['ok', 'Durée totale : 14 h = durée de la formation']])
    expect(within(fenetre).queryByRole('button', { name: '✨ Proposer une autre version' })).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider le programme' }))
    expect(carte().textContent).toContain('✓ 6 séquences')
    expect(carte().textContent).not.toContain('à relire')
    expect(ouvrirProgramme().querySelectorAll('.seq.ia')).toHaveLength(0)
  })

  it('« Tout accepter » valide aussi le programme proposé', async () => {
    simuler({ proposition: AVEC_PROGRAMME })
    await ouvrir()
    await importer()
    fireEvent.click(screen.getByRole('button', { name: 'Tout accepter' }))
    expect(carte().textContent).toContain('✓ 6 séquences')
    expect(screen.getByText('Tous les blocs proposés ont été relus.')).toBeTruthy()
  })
})

describe('« ✨ Proposer les séquences avec l’IA » (SCRUM-310)', () => {
  it('critère 2 : sans objectif, le bouton est désactivé avec « Saisissez d’abord les objectifs »', async () => {
    simuler()
    await ouvrir()
    const fenetre = ouvrirProgramme()
    const bouton = await within(fenetre).findByRole('button', { name: '✨ Proposer les séquences avec l’IA' })
    expect(bouton.disabled).toBe(true)
    expect(bouton.title).toBe('Saisissez d’abord les objectifs')
    expect(within(fenetre).getByText('Saisissez d’abord les objectifs')).toBeTruthy()
    expect(within(fenetre).getByText('Aucun objectif pédagogique saisi.')).toBeTruthy()
  })

  it('critère 4 : séquences proposées, puis une séquence supprimée : les contrôles se recalculent', async () => {
    const fetchMock = simuler()
    await ouvrir()
    await importer()
    const fenetre = ouvrirProgramme()
    fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Proposer les séquences avec l’IA' }))
    expect(await within(fenetre).findByText('L’IA prépare le programme…')).toBeTruthy()
    await waitFor(() => expect(fenetre.querySelectorAll('.seq.ia')).toHaveLength(6))
    const corps = fetchMock.mock.calls.find(([u]) => u.includes('/formations/ia/programme/'))[1].body
    expect([JSON.parse(corps.get('objectifs')), corps.get('duree_heures'), corps.get('modalite'), corps.get('fichier').name])
      .toEqual([OBJECTIFS, '14', 'PRESENTIEL', 'programme-excel.pdf'])
    expect(carte().textContent).toContain('✨ 6 séquences proposées · à relire')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Supprimer la séquence 6' }))
    expect(controles(fenetre)).toEqual([['warn', 'La durée des séquences (11 h) ne correspond pas à la durée de la formation (14 h).'],
      ['ok', 'Chaque objectif est relié à au moins une séquence']])
  })

  it('IA indisponible : message, « Ajouter une séquence » reste utilisable', async () => {
    simuler({ programme: () => ok({ code: 'IA_INDISPONIBLE', detail: 'x' }, 503) })
    await ouvrir()
    await importer()
    const fenetre = ouvrirProgramme()
    fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Proposer les séquences avec l’IA' }))
    expect(await screen.findByText('L’IA n’est pas disponible pour le moment, réessayez plus tard.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter une séquence' }))
    expect(fenetre.querySelectorAll('.seq')).toHaveLength(1)
  })

  it('séquences de l’IA dans le format de l’écran', () => {
    expect(sequencesDepuisIa([{ ...seq('Un', 3.5, [1, 9]), modalite: 'DISTANCIEL_ASYNCHRONE' }], ['A', 'B'])).toEqual([{
      seq: 'Un', duree: '3,5', modalite: 'Distanciel asynchrone (e-learning)', contenu: 'Contenu Un', activites: 'Exercices',
      supports: '', evalseq: 'Quiz', objectifs: ['B'] }])
  })
})

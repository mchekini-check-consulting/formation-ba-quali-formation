import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { compteur, MESSAGE_DOCUMENTS_LIES, messageContientAussi, pastilleReponses } from './regleQuestionnaires'

// SCRUM-172 (demande de la BA) : l'onglet Questionnaires ne contient plus que la frise « Envois programmés » ; sur un
// envoi parti, chaque questionnaire a son compteur de réponses et sa pastille, qui ouvrent la fenêtre « Destinataires »,
// où « Répondu le … » ouvre la réponse en lecture seule (backend simulé)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 3, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const personne = (id, nom) => ({ categorie: 'APPRENANT', id, nom, email: `${id}@exemple.fr` })
const PARTI = {
  id: 1, date: '2026-12-05', heure: '17:00', mode: 'AUTOMATIQUE', statut: 'ENVOYE', depart: { date: '2026-12-05', heure: '17:00' },
  echecs: 0, destinataires: [personne(11, 'Sophie Leroy'), personne(12, 'Paul Durand'), personne(13, 'Thomas Petit')],
  elements: [{ type: 'DOCUMENT', reference: 'ATTESTATION', nom: 'Attestation' },
    { type: 'QUESTIONNAIRE', reference: 'origine-SAT', nom: 'Satisfaction à chaud', reponses: 2, attendus: 3 },
    { type: 'QUESTIONNAIRE', reference: 'origine-POS', nom: 'Positionnement', reponses: 3, attendus: 3 }],
}
const PROGRAMME = { ...PARTI, id: 2, date: '2026-12-08', heure: '09:00', statut: 'PROGRAMME', depart: null,
  elements: [{ type: 'QUESTIONNAIRE', reference: 'origine-FROID', nom: 'Évaluation à froid' }] }
const DOCUMENTS = { ...PROGRAMME, id: 3, elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }] }
const recu = (id, nom, reponse) => ({
  id, categorie: 'APPRENANT', nom, email: `${id}@exemple.fr`, etat: 'ENVOYE', envoye: { date: '2026-12-05', heure: '17:00' },
  interlocuteur: '', documents: [],
  questionnaires: [{ nom: 'Satisfaction à chaud', reponse, repondu: reponse ? { date: '2026-12-05', heure: '18:04' } : null }],
})
const DESTINATAIRES = {
  envoi: { id: 1, date: '2026-12-05', heure: '17:00', statut: 'ENVOYE', motif_non_envoi: '' },
  destinataires: [recu(101, 'Sophie Leroy', 31), recu(102, 'Paul Durand', null)],
}
const REPONSE = {
  organisme: 'Cap Compétences', formation: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05',
  nom: 'Satisfaction à chaud', destinataire: 'Sophie Leroy', recu: { date: '2026-12-05', heure: '18:04' }, reponses: { '0-0': 'Très bien' },
  questionnaire: { nom: 'Satisfaction à chaud', introduction: 'Merci de votre retour.', sections: [{ titre: '', questions: [{ type: 'texte_long', texte: 'Commentaire' }] }] },
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrirOnglet(envois = [PARTI, PROGRAMME, DOCUMENTS]) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/organisme/emails/etat/')) return ok({ adresse_renseignee: true, gestionnaire: true })
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    if (url.endsWith('/sessions/5/envois/1/destinataires/')) return ok(DESTINATAIRES)
    if (url.endsWith('/sessions/5/questionnaires/31/')) return ok(REPONSE)
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Questionnaires' }))
}
const frise = () => screen.findByRole('region', { name: /Envois programmés/ })

describe('Onglet Questionnaires : frise et réponses (SCRUM-172)', () => {
  it('plus de liste ni de filtres : seulement la frise des envois de questionnaires', async () => {
    await ouvrirOnglet()
    const f = await frise()
    expect(within(f).getByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /Filtrer/ })).toBeNull()
    expect(within(f).queryByText('Attestation')).toBeNull()
    expect(within(f).queryByText('Convocation')).toBeNull()
  })

  it('envoi parti : compteur et pastille de chaque questionnaire ; envoi programmé : ni compteur ni pastille', async () => {
    await ouvrirOnglet()
    const f = await frise()
    const reponses = within(f).getByRole('list', { name: 'Réponses aux questionnaires' })
    expect(within(reponses).getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'Satisfaction à chaud · 2 réponses sur 31 en attente',
      'Positionnement · 3 réponses sur 3Toutes les réponses reçues',
    ])
    expect(within(f).getByRole('button', { name: '1 en attente' }).className).toContain('oq-attente')
    expect(within(f).getByRole('button', { name: 'Toutes les réponses reçues' }).className).toContain('app-pastille-verte')
    expect(within(f).getAllByRole('list', { name: 'Réponses aux questionnaires' })).toHaveLength(1)
    expect(within(f).getByRole('button', { name: 'Évaluation à froid' })).toBeTruthy()
  })

  it('compteur ou pastille -> fenêtre « Destinataires » ; « Répondu le … » ouvre la réponse, « En attente » non', async () => {
    await ouvrirOnglet()
    const f = await frise()
    for (const nom of ['2 réponses sur 3', '1 en attente']) {
      fireEvent.click(within(f).getByRole('button', { name: nom }))
      const fenetre = await screen.findByRole('dialog', { name: 'Destinataires' })
      fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    }
    fireEvent.click(within(f).getByRole('button', { name: '2 réponses sur 3' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Destinataires' })
    const paul = (await within(fenetre).findByText('Paul Durand', { selector: 'b' })).closest('li')
    expect(within(paul).queryByRole('button', { name: 'En attente' })).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Répondu le 05/12/2026 à 18 h 04' }))
    expect(await within(fenetre).findByText('Merci de votre retour.')).toBeTruthy()
    expect(within(fenetre).getByRole('textbox').value).toBe('Très bien')
    expect(within(fenetre).getByRole('group', { name: 'Réponses (lecture seule)' }).disabled).toBe(true)
    fireEvent.click(within(fenetre).getByRole('button', { name: '← Retour aux destinataires' }))
    expect(within(fenetre).getByText('Sophie Leroy', { selector: 'b' })).toBeTruthy()
  })

  it('sans envoi de questionnaire : message', async () => {
    await ouvrirOnglet([DOCUMENTS])
    expect(await screen.findByText('Aucun questionnaire envoyé ni programmé pour cette session.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: /Envois programmés/ })).toBeNull()
  })

  it('erreur de chargement des envois : message', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.endsWith('/sessions/5/envois/') ? ok({ detail: 'Erreur' }, 500)
      : url.endsWith('/sessions/5/') ? ok(EXCEL) : ok({ id: 1, email: 'camille@organisme.fr' }))))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Questionnaires' }))
    await vi.waitFor(() => expect(screen.queryByText('Chargement des envois…')).toBeNull())
    expect(screen.queryByRole('region', { name: /Envois programmés/ })).toBeNull()
  })
})

describe('Règles de l’onglet Questionnaires (SCRUM-172)', () => {
  it('compteur, pastille, envoi mixte', () => {
    expect([compteur({ reponses: 0, attendus: 3 }), compteur({ reponses: 1, attendus: 3 }), compteur({ reponses: 2, attendus: 3 })])
      .toEqual(['0 réponse sur 3', '1 réponse sur 3', '2 réponses sur 3'])
    expect(pastilleReponses({ reponses: 1, attendus: 3 })).toEqual({ texte: '2 en attente', classe: 'oq-attente' })
    expect(pastilleReponses({ reponses: 3, attendus: 3 })).toEqual({ texte: 'Toutes les réponses reçues', classe: 'app-pastille-verte' })
    expect(messageContientAussi(PARTI)).toBe('Cet envoi contient aussi : Attestation.')
    expect(MESSAGE_DOCUMENTS_LIES).toBe('La date, le mode et les destinataires s’appliquent aussi à ces documents.')
  })
})

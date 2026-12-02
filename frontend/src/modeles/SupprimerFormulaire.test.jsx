import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { messageDuplique, peutSupprimer } from './serviceApi'

// SCRUM-243 « Supprimer un questionnaire ou un quiz créé ou importé » (RG77) : GET /formulaires/?type=… et
// DELETE /formulaires/<id>/ simulés
const CONTENU = { introduction: '', sections: [{ titre: 'Partie 1', questions: [{ texte: 'Votre avis ?', type: 'texte_long', options: [], obligatoire: true }] }] }
const formulaire = (id, nom, autres = {}) => ({ id, code_origine: null, type: 'QUIZ', nom, statut: 'CREE', contenu: CONTENU,
  date_maj: null, nom_fichier_importe: null, variables: [], nb_formations_copie: 0, ...autres })
const QUIZ_A_SUPPRIMER = formulaire(5, 'Quiz de test à supprimer')
const QUIZ_DUPLIQUE = formulaire(6, 'Quiz final Excel', { nb_formations_copie: 1 })
const QUIZ_IMPORTE = formulaire(7, 'Quiz importé', { statut: 'IMPORTE', nom_fichier_importe: 'quiz.xlsx' })
const SATISFACTION = { ...formulaire('origine-SATISFACTION_CHAUD', 'Satisfaction à chaud'), code_origine: 'SATISFACTION_CHAUD',
  type: 'QUESTIONNAIRE', statut: 'ORIGINE' }
const PERSONNALISE = { ...SATISFACTION, id: 12, nom: 'Avis du formateur', code_origine: 'AVIS_FORMATEUR', statut: 'PERSONNALISE' }
const VERSION_IMPORTEE = { ...SATISFACTION, id: 13, nom: 'Avis du financeur', code_origine: 'AVIS_FINANCEUR', statut: 'IMPORTE' }
const POSITIONNEMENT = formulaire(8, 'Questionnaire de positionnement', { type: 'QUESTIONNAIRE' })
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ supprimer = () => ({ ok: true, status: 204, json: async () => { throw new Error('vide') } }) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (options.method === 'DELETE') return supprimer(url)
    if (url.endsWith('/formulaires/?type=QUIZ')) return ok({ formulaires: [QUIZ_A_SUPPRIMER, QUIZ_DUPLIQUE, QUIZ_IMPORTE] })
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) {
      return ok({ formulaires: [SATISFACTION, PERSONNALISE, VERSION_IMPORTEE, POSITIONNEMENT] })
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function afficher(rubrique, options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/bibliotheque/${rubrique}`] })} />)
  await screen.findAllByRole('article')
  return fetchMock
}
const carte = (nom) => screen.getByRole('article', { name: nom })
const lienSupprimer = (nom) => within(carte(nom)).queryByRole('button', { name: 'Supprimer' })
const suppressions = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'DELETE')

describe('Supprimer un questionnaire ou un quiz (SCRUM-243)', () => {
  it('CA1 : quiz « Créé par vous » : « Supprimer » puis confirmer : la carte disparaît, « « … » supprimé. »', async () => {
    const fetchMock = await afficher('quiz')
    expect(lienSupprimer('Quiz de test à supprimer').className).toContain('mod-supprimer') // en rouge
    fireEvent.click(lienSupprimer('Quiz de test à supprimer'))
    const fenetre = screen.getByRole('dialog', { name: 'Supprimer « Quiz de test à supprimer » ?' })
    expect(fenetre.textContent).toContain('Le quiz sera supprimé de la Bibliothèque. Cette action est définitive.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByText('« Quiz de test à supprimer » supprimé.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Quiz de test à supprimer' })).toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(suppressions(fetchMock).map(([u]) => u)).toEqual([expect.stringMatching(/\/formulaires\/5\/$/)])
    expect(carte('Quiz importé')).toBeTruthy()
  })

  it('CA2 : « Annuler » : rien n’est supprimé', async () => {
    const fetchMock = await afficher('quiz')
    fireEvent.click(lienSupprimer('Quiz importé'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(carte('Quiz importé')).toBeTruthy()
    expect(suppressions(fetchMock)).toHaveLength(0)
  })

  it('CA3 : pas de lien sur les questionnaires fournis (même personnalisés ou importés) ; lien sur un questionnaire créé', async () => {
    await afficher('questionnaires')
    for (const nom of ['Satisfaction à chaud', 'Avis du formateur', 'Avis du financeur']) {
      expect(lienSupprimer(nom)).toBeNull()
    }
    expect(lienSupprimer('Questionnaire de positionnement')).toBeTruthy()
    fireEvent.click(lienSupprimer('Questionnaire de positionnement'))
    expect(screen.getByRole('dialog').textContent).toContain('Le questionnaire sera supprimé de la Bibliothèque.')
  })

  it('CA4 : questionnaire utilisé dans 2 sessions : message du serveur après confirmation, la carte reste', async () => {
    const message = '« Questionnaire de positionnement » est utilisé dans 2 sessions : il ne peut pas être supprimé.'
    await afficher('questionnaires', { supprimer: () => ok({ code: 'FORMULAIRE_UTILISE', nombre: 2, detail: message }, 409) })
    fireEvent.click(lienSupprimer('Questionnaire de positionnement'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(carte('Questionnaire de positionnement')).toBeTruthy()
  })

  it('CA5 : quiz dupliqué pour « BA » : message dès le clic, sans fenêtre, rien n’est supprimé', async () => {
    const fetchMock = await afficher('quiz')
    fireEvent.click(lienSupprimer('Quiz final Excel'))
    expect(screen.getByText('« Quiz final Excel » a été dupliqué pour 1 formation : il ne peut pas être supprimé.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(suppressions(fetchMock)).toHaveLength(0)
    expect(carte('Quiz final Excel')).toBeTruthy()
  })

  it('dernier quiz supprimé : la rubrique Quiz vide (deux grandes cartes) s’affiche', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (options.method === 'DELETE') return { ok: true, status: 204, json: async () => null }
      return ok({ formulaires: [QUIZ_A_SUPPRIMER] })
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/bibliotheque/quiz'] })} />)
    fireEvent.click(within(await screen.findByRole('article', { name: 'Quiz de test à supprimer' })).getByRole('button', { name: 'Supprimer' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByRole('button', { name: /^Créer un quiz/ })).toBeTruthy()
    expect(document.querySelector('.frm-depart')).toBeTruthy()
  })

  it('règles : lien seulement pour « Créé par vous » ou importé sans origine ; pluriel du message', () => {
    expect([QUIZ_A_SUPPRIMER, QUIZ_IMPORTE, SATISFACTION, PERSONNALISE, VERSION_IMPORTEE].map(peutSupprimer))
      .toEqual([true, true, false, false, false])
    expect(peutSupprimer({ ...QUIZ_A_SUPPRIMER, statut: 'FORMATION' })).toBe(false)
    expect(messageDuplique('Quiz', 3)).toBe('« Quiz » a été dupliqué pour 3 formations : il ne peut pas être supprimé.')
  })
})

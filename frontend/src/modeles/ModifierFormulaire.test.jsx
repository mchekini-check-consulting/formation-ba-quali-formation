import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-237 « Modifier un questionnaire ou un quiz sur la page » (RG46 à RG52) : GET /formulaires/<id>/, /variables/
// et PUT /formulaires/<id>/ simulés
const question = (texte, type = 'echelle_1_5', options = []) => ({ texte, type, options, obligatoire: true })
const CONTENU = {
  introduction: 'Merci d\'avoir suivi la formation « {{formation_intitule}} ».',
  sections: [
    { titre: '1. Avant la formation', questions: [question('Les informations étaient claires'), question('Le délai vous a convenu')] },
    { titre: '2. Les objectifs', questions: [question('Les objectifs étaient clairs')] },
  ],
}
const CATALOGUE = [
  { code: 'session_date_debut', libelle: 'Date de début', categorie: 'Session', exemple: '12/01/2027' },
  { code: 'formation_intitule', libelle: 'Intitulé de la formation', categorie: 'Formation', exemple: 'Management d’équipe' },
  { code: 'apprenant_prenom', libelle: 'Prénom', categorie: 'Apprenant', exemple: 'Camille' },
  { code: 'client_nom', libelle: 'Raison sociale du client', categorie: 'Client', exemple: 'Cobalt' },
]
const SATISFACTION = { id: 'origine-SATISFACTION_CHAUD', code_origine: 'SATISFACTION_CHAUD', type: 'QUESTIONNAIRE',
  nom: 'Satisfaction à chaud', statut: 'ORIGINE', contenu: CONTENU, date_maj: null, nom_fichier_importe: null,
  variables: [], nombre_questions: 3, parametres: null }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend(formulaire = SATISFACTION, { put } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok(CATALOGUE)
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [formulaire] })
    if (url.endsWith(`/formulaires/${encodeURIComponent(formulaire.id)}/`)) {
      if (options.method === 'PUT') {
        if (put) return put(JSON.parse(options.body))
        const { nom, contenu } = JSON.parse(options.body)
        return ok({ ...formulaire, id: 12, nom, contenu, statut: formulaire.statut === 'ORIGINE' ? 'PERSONNALISE' : formulaire.statut })
      }
      return ok(formulaire)
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrir(formulaire = SATISFACTION, options) {
  const fetchMock = simulerBackend(formulaire, options)
  const router = createMemoryRouter(routes, { initialEntries: [`/bibliotheque/questionnaires/${encodeURIComponent(formulaire.id)}`] })
  render(<RouterProvider router={router} />)
  const page = await screen.findByRole('article', { name: formulaire.nom })
  return { fetchMock, router, page }
}
const champ = (nom) => screen.getByRole('textbox', { name: nom })
const ecrire = (element, valeur) => fireEvent.change(element, { target: { value: valeur } })
const puts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT')
const enregistrer = () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
const nonEnregistre = () => screen.queryByText('Modifications non enregistrées')

describe('Modifier un questionnaire sur la page (SCRUM-237)', () => {
  it('CA1 : clic sur la question 2, nouveau texte : la page change et « Modifications non enregistrées » s’affiche', async () => {
    await ouvrir()
    expect(nonEnregistre()).toBeNull()
    ecrire(champ('Question 2'), 'Le délai entre l’inscription et la formation vous a convenu')
    expect(champ('Question 2').value).toBe('Le délai entre l’inscription et la formation vous a convenu')
    expect(nonEnregistre()).toBeTruthy()
  })

  it('RG46 : introduction et titre de partie se modifient comme un texte', async () => {
    await ouvrir()
    ecrire(champ('Texte d’introduction'), 'Merci pour votre avis.')
    ecrire(champ('Titre de la partie 2'), '2. Vos objectifs')
    expect([champ('Texte d’introduction').value, champ('Titre de la partie 2').value]).toEqual(['Merci pour votre avis.', '2. Vos objectifs'])
  })

  it('CA2 : « Choix unique » dans la barre de la question 2 : des réponses à compléter apparaissent', async () => {
    const { page } = await ouvrir()
    const type = screen.getByRole('combobox', { name: 'Type de réponse de la question 2' })
    expect([...type.options].map((o) => o.text)).toEqual(['Choix unique', 'Choix multiples', 'Échelle de 1 à 5', 'Note de 0 à 10',
      'Oui / Non', 'Oui / Non + précision', 'Auto-évaluation par objectif', 'Réponse courte', 'Réponse longue', 'Nombre'])
    fireEvent.change(type, { target: { value: 'choix_unique' } })
    expect([champ('Réponse 1 de la question 2').value, champ('Réponse 2 de la question 2').value]).toEqual(['Réponse 1', 'Réponse 2'])
    fireEvent.click(within(page).getByRole('button', { name: '+ Ajouter une réponse' }))
    expect(champ('Réponse 3 de la question 2').value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer la réponse 1' }))
    expect(champ('Réponse 1 de la question 2').value).toBe('Réponse 2')
  })

  it('CA3 / CA4 : curseur dans la question 2, « Oui / Non » : question vide en 3e position ; enregistrer : encadré rouge, message, rien n’est envoyé', async () => {
    const { fetchMock, page } = await ouvrir()
    fireEvent.focus(champ('Question 2'))
    const panneau = screen.getByRole('complementary', { name: 'Outils de modification du questionnaire' })
    fireEvent.click(within(panneau).getByRole('button', { name: 'Oui / Non' }))
    expect(champ('Question 3').value).toBe('')
    expect(screen.getByRole('combobox', { name: 'Type de réponse de la question 3' }).value).toBe('oui_non')
    expect(champ('Question 4').value).toBe('Les objectifs étaient clairs')
    expect(page.querySelector('.pm-erreur')).toBeNull() // pas d'encadré avant « Enregistrer »
    enregistrer()
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['La question 3 n\'a pas de texte.', 'Texte de la question à saisir'])
    const encadre = page.querySelector('.pm-erreur')
    expect(within(encadre).getByRole('textbox', { name: 'Question 3' })).toBeTruthy()
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('RG46 : « + Ajouter une question » sous une partie : à la fin de cette partie', async () => {
    const { page } = await ouvrir()
    const boutons = within(page).getAllByRole('button', { name: 'Ajouter une question dans cette partie' })
    fireEvent.click(boutons[0])
    expect(champ('Question 3').value).toBe('')
    expect(champ('Question 4').value).toBe('Les objectifs étaient clairs')
  })

  it('RG48 : barre de la question : descendre la dernière question d’une partie la met dans la partie suivante ; dupliquer ; supprimer', async () => {
    await ouvrir()
    fireEvent.click(screen.getByRole('button', { name: 'Descendre la question 2' }))
    expect(screen.getByRole('button', { name: 'Monter la question 1' }).disabled).toBe(true)
    // La question 2 est maintenant la première de la partie 2 : toujours la 2e, avant « Les objectifs »
    expect(champ('Question 2').value).toBe('Le délai vous a convenu')
    fireEvent.click(screen.getByRole('button', { name: 'Monter la question 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dupliquer la question 1' }))
    expect([champ('Question 1').value, champ('Question 2').value]).toEqual(['Les informations étaient claires', 'Les informations étaient claires'])
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer la question 2' }))
    expect(champ('Question 2').value).toBe('Le délai vous a convenu')
    expect(document.querySelector('.frm-meta').textContent).toContain('3 questions')
    expect(screen.getByRole('button', { name: 'Descendre la question 3' }).disabled).toBe(true)
  })

  it('RG48 : obligatoire ou facultative', async () => {
    const { page } = await ouvrir()
    const obligatoires = within(page).getAllByRole('switch', { name: 'Obligatoire' })
    fireEvent.click(obligatoires[0])
    expect(page.querySelectorAll('.pf-obligatoire')).toHaveLength(2)
  })

  it('RG48 : parties : « + Ajouter une partie », monter, supprimer (ses questions vont à la voisine)', async () => {
    const { page } = await ouvrir()
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une partie' }))
    expect(champ('Titre de la partie 3').value).toBe('Nouvelle partie')
    expect(champ('Question 4').value).toBe('')
    const supprimer = within(page).getAllByRole('button', { name: 'Supprimer la partie' })
    fireEvent.click(supprimer[1])
    expect(within(page).getAllByRole('textbox', { name: /^Titre de la partie/ }).map((c) => c.value)).toEqual(['1. Avant la formation', 'Nouvelle partie'])
    expect(champ('Question 3').value).toBe('Les objectifs étaient clairs')
    fireEvent.click(within(page).getAllByRole('button', { name: 'Monter la partie' })[1])
    expect(champ('Titre de la partie 1').value).toBe('Nouvelle partie')
    fireEvent.click(within(page).getAllByRole('button', { name: 'Supprimer la partie' })[0])
    expect(within(page).getAllByRole('button', { name: 'Supprimer la partie' })[0].disabled).toBe(true) // au moins une partie
  })

  it('RG52 : Variables : clic dans un texte puis sur une variable : {{code}} inséré au curseur ; catégories Session, Formation, Apprenant', async () => {
    await ouvrir()
    const panneau = screen.getByRole('complementary', { name: 'Outils de modification du questionnaire' })
    expect(within(panneau).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Session', 'Formation', 'Apprenant'])
    const question1 = champ('Question 1')
    fireEvent.focus(question1)
    question1.setSelectionRange(4, 4)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Prénom' }))
    expect(question1.value).toBe('Les {{apprenant_prenom}}informations étaient claires')
  })

  it('RG52 : variable sans texte cliqué : message', async () => {
    await ouvrir()
    const panneau = screen.getByRole('complementary', { name: 'Outils de modification du questionnaire' })
    fireEvent.click(within(panneau).getByRole('button', { name: 'Prénom' }))
    expect(await screen.findByText('Cliquez d’abord dans un texte.')).toBeTruthy()
  })

  it('panneau : import et modèle Excel affichés, inactifs jusqu’à SCRUM-242', async () => {
    await ouvrir()
    expect(screen.getByRole('button', { name: /Importer mon questionnaire \(Word ou Excel\)/ }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Télécharger le modèle Excel' }).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /Créer un questionnaire/ })).toBeNull() // SCRUM-238
  })

  it('CA6 : enregistrer un modèle d’origine modifié : PUT, message, statut « Personnalisé », plus de modification en attente', async () => {
    const { fetchMock } = await ouvrir()
    ecrire(champ('Question 2'), 'Le délai vous a-t-il convenu ?')
    enregistrer()
    expect(await screen.findByText('Questionnaire enregistré.')).toBeTruthy()
    const [[adresse, options]] = puts(fetchMock)
    expect(adresse).toMatch(/\/formulaires\/origine-SATISFACTION_CHAUD\/$/)
    const corps = JSON.parse(options.body)
    expect(corps.nom).toBe('Satisfaction à chaud')
    expect(corps.contenu.sections[0].questions[1].texte).toBe('Le délai vous a-t-il convenu ?')
    expect(document.querySelector('.frm-meta').textContent).toBe('Personnalisé3 questions')
    expect(nonEnregistre()).toBeNull()
  })

  it('refus du serveur (400) : son message, rien ne change', async () => {
    await ouvrir(SATISFACTION, { put: () => ok({ code: 'FORMULAIRE_INVALIDE', detail: 'La question 2 n\'a pas de texte.', question: 2 }, 400) })
    ecrire(champ('Question 1'), 'Autre texte')
    enregistrer()
    expect((await screen.findByRole('alert')).textContent).toBe('La question 2 n\'a pas de texte.')
    expect(nonEnregistre()).toBeTruthy()
  })

  it('CA5 : modifié puis « ← Retour » › « Quitter sans enregistrer » : rien n’est envoyé', async () => {
    const { fetchMock, router } = await ouvrir()
    ecrire(champ('Question 2'), 'Modifiée')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })
    expect(fenetre.textContent).toContain('Vos modifications seront perdues.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Continuer' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(champ('Question 2').value).toBe('Modifiée')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('sans modification ou après enregistrement : « ← Retour » quitte sans fenêtre', async () => {
    const { router } = await ouvrir()
    ecrire(champ('Question 2'), 'Modifiée')
    enregistrer()
    await screen.findByText('Questionnaire enregistré.')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('CA7 : questionnaire fourni : titre non modifiable ; créé par vous : titre modifiable et contrôlé', async () => {
    await ouvrir()
    expect(champ('Titre').disabled).toBe(true)
    cleanup()
    const cree = { ...SATISFACTION, id: 4, code_origine: null, statut: 'CREE', nom: 'Point d’étape' }
    const { fetchMock } = await ouvrir(cree)
    expect(champ('Titre').disabled).toBe(false)
    ecrire(champ('Titre'), 'Nouveau questionnaire')
    enregistrer()
    expect(screen.getByRole('alert').textContent).toBe('Donnez un titre à votre questionnaire avant d\'enregistrer.')
    ecrire(champ('Titre'), 'Point d’étape à mi-parcours')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Point d’étape à mi-parcours')
    enregistrer()
    await screen.findByText('Questionnaire enregistré.')
    expect(JSON.parse(puts(fetchMock)[0][1].body).nom).toBe('Point d’étape à mi-parcours')
  })

  it('aperçu : page en lecture seule avec les exemples, sans panneau ni outils de modification', async () => {
    await ouvrir()
    ecrire(champ('Question 1'), 'Bonjour {{apprenant_prenom}}')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }))
    const apercu = screen.getByRole('article', { name: 'Satisfaction à chaud (aperçu)' })
    expect(apercu.textContent).toContain('Bonjour Camille')
    expect(apercu.querySelectorAll('input, textarea, select')).toHaveLength(0)
    expect(screen.queryByRole('complementary', { name: 'Outils de modification du questionnaire' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Ajouter une partie' }).disabled).toBe(true)
  })
})

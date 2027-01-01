import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { routes } from '../App'
import { life } from '../formations/catalogue'
import * as service from '../formations/service'

beforeEach(() => service.chargerExemples())
afterEach(cleanup)

async function afficherListe(state) {
  const router = createMemoryRouter(routes, { initialEntries: [{ pathname: '/formations', state }] })
  const vue = render(<RouterProvider router={router} />)
  await screen.findByRole('toolbar', { name: 'Filtrer par statut' })
  return { router, ...vue }
}
// Date fixe : sessions d'exemple (septembre et novembre 2026, janvier et mars 2027) en cours ou à venir le 08/11/2026
function dateFixe() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-08T12:00:00Z'))
  onTestFinished(() => vi.useRealTimers())
}
const titres = (container) => Array.from(container.querySelectorAll('.fl-nom')).map((b) => b.textContent)
const carte = (titre) => screen.getByRole('button', { name: titre }).closest('article, tr')
const filtre = (nom) => within(screen.getByRole('toolbar')).getByRole('button', { name: new RegExp(`^${nom}`) })
const recherche = (valeur) => fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher une formation' }), { target: { value: valeur } })
const texte = (el) => el.textContent.replace(/\s+/g, ' ').trim()
const cadre = () => screen.getByRole('region')
// Dégradé tel que le navigateur l'écrit (couleurs en rgb)
const degrade = ([debut, fin]) => {
  const el = document.createElement('span')
  el.style.backgroundImage = `linear-gradient(135deg, ${debut}, ${fin})`
  return el.style.backgroundImage
}

describe('Liste des formations', () => {
  it('SCRUM-283 : onglet de départ passé par la navigation (« Compléter » du tableau de bord : À compléter) ; inconnu : Toutes', async () => {
    const { container } = await afficherListe({ filtre: 'incomplete' })
    expect(filtre('À compléter').getAttribute('aria-pressed')).toBe('true')
    const attendues = (await service.listerFormations()).filter((f) => life(f) === 'incomplete').map((f) => f.title)
    expect(titres(container).sort()).toEqual(attendues.sort())
    cleanup()
    await afficherListe({ filtre: 'nimporte' })
    expect(filtre('Toutes').getAttribute('aria-pressed')).toBe('true')
  })

  it('en-tête : « Formations » et « Créer une formation » sous la barre du haut, sans phrase d’introduction', async () => {
    const { container, router } = await afficherListe()
    const entete = container.querySelector('.wrap .page-head')
    expect(within(entete).getByRole('heading', { level: 1, name: 'Formations' })).toBeTruthy()
    expect(container.querySelector('.topbar-page').textContent).toBe('')
    expect(screen.queryByText(/Retrouvez toutes vos formations/)).toBeNull()
    fireEvent.click(within(entete).getByRole('button', { name: 'Créer une formation' }))
    expect(router.state.location.pathname).toBe('/formations/nouvelle')
  })

  it('ordre : à compléter, puis brouillons, puis validées ; ensuite par nom', async () => {
    const { container } = await afficherListe()
    expect(titres(container)).toEqual(['Gestion de projet agile', "Management d'équipe — niveau 2", 'Anglais professionnel', 'Sauveteur secouriste du travail (SST)',
      'Bureautique — initiation', 'Business Analyst — les fondamentaux en contexte agile', 'Excel avancé', "Management d'équipe — niveau 1", 'Prise de parole en public'])
  })

  it('onglets dans l’ordre de la maquette, avec leur nombre ; « Toutes » sans les archivées ; chaque onglet filtre', async () => {
    await service.archiver(2)
    const { container } = await afficherListe()
    const boutons = within(screen.getByRole('toolbar', { name: 'Filtrer par statut' })).getAllByRole('button')
    expect(boutons.map((b) => b.textContent)).toEqual(['Toutes8', 'À compléter2', 'Validées4', 'Brouillons2', 'Archivées1'])
    expect(titres(container)).not.toContain('Excel avancé')
    fireEvent.click(filtre('Brouillons'))
    expect(filtre('Brouillons').getAttribute('aria-pressed')).toBe('true')
    expect(filtre('Toutes').getAttribute('aria-pressed')).toBe('false')
    expect(titres(container)).toEqual(['Anglais professionnel', 'Sauveteur secouriste du travail (SST)'])
    fireEvent.click(filtre('Archivées'))
    expect(titres(container)).toEqual(['Excel avancé'])
    fireEvent.click(filtre('Validées'))
    expect(titres(container)).toHaveLength(4)
  })

  it('recherche par nom, sans tenir compte des majuscules ni des accents', async () => {
    const { container } = await afficherListe()
    recherche('EQUIPE')
    expect(titres(container)).toEqual(["Management d'équipe — niveau 2", "Management d'équipe — niveau 1"])
    recherche('excel')
    expect(titres(container)).toEqual(['Excel avancé'])
  })

  it('filtre par thème : « Tous les thèmes » puis les thèmes présents, déduits du nom ; il se combine avec l’onglet', async () => {
    const { container } = await afficherListe()
    const choix = screen.getByRole('combobox', { name: 'Filtrer par thème' })
    expect(Array.from(choix.options).map((o) => o.textContent)).toEqual(['Tous les thèmes', 'Bureautique', 'Business Analyst', 'Gestion de projet', 'Langues',
      'Management', 'Prise de parole', 'Santé et sécurité'])
    fireEvent.change(choix, { target: { value: 'excel' } })
    expect(titres(container)).toEqual(['Bureautique — initiation', 'Excel avancé'])
    fireEvent.click(filtre('À compléter'))
    expect(screen.getByText('Aucune formation ici')).toBeTruthy()
  })

  it('cas vide : « Aucune formation ici » ; « Tout afficher » remet l’onglet, la recherche et le thème', async () => {
    const { container } = await afficherListe()
    fireEvent.change(screen.getByRole('combobox', { name: 'Filtrer par thème' }), { target: { value: 'langue' } })
    fireEvent.click(filtre('Validées'))
    recherche('zzz')
    expect(titres(container)).toEqual([])
    expect(screen.getByText('Aucune formation ici')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Tout afficher' }))
    expect(titres(container)).toHaveLength(9)
    expect(filtre('Toutes').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('searchbox', { name: 'Rechercher une formation' }).value).toBe('')
    expect(screen.getByRole('combobox', { name: 'Filtrer par thème' }).value).toBe('')
  })
})

describe('Cadre de synthèse', () => {
  it('formations prêtes, pastilles sans les archivées, et les formations à compléter (sans les brouillons)', async () => {
    dateFixe()
    await service.archiver(7) // une validée avec des sessions : elle ne compte plus
    await afficherListe()
    expect(screen.getByRole('heading', { level: 2, name: '4 formations sont prêtes' })).toBeTruthy()
    expect(within(cadre()).getAllByRole('listitem').map(texte)).toEqual(['8 formations', '4 validées', '2 sessions en cours ou à venir'])
    // Sessions : texte court à l'écran, « en cours ou à venir » au survol et pour les lecteurs d'écran
    const sessions = within(cadre()).getAllByRole('listitem')[2]
    expect(sessions.getAttribute('title')).toBe('sessions en cours ou à venir')
    expect(sessions.querySelector('.fl-sr').textContent).toBe(' en cours ou à venir')
    expect(texte(cadre().querySelector('.fl-a-completer'))).toBe("2 Formations à compléter Gestion de projet agile, Management d'équipe — niveau 2 Compléter")
  })

  it('plusieurs formations à compléter : « Compléter » active l’onglet « À compléter » et remet la recherche', async () => {
    const { container } = await afficherListe()
    recherche('excel')
    fireEvent.click(within(cadre()).getByRole('button', { name: 'Compléter' }))
    expect(filtre('À compléter').getAttribute('aria-pressed')).toBe('true')
    expect(titres(container)).toEqual(['Gestion de projet agile', "Management d'équipe — niveau 2"])
  })

  it('une seule formation à compléter : au singulier, et « Compléter » ouvre cette formation', async () => {
    await service.archiver(9)
    const { router } = await afficherListe()
    expect(texte(cadre().querySelector('.fl-a-completer'))).toBe("1 Formation à compléter Management d'équipe — niveau 2 Compléter")
    fireEvent.click(within(cadre()).getByRole('button', { name: 'Compléter' }))
    expect(router.state.location.pathname).toBe('/formations/1/modifier')
    expect(router.state.location.search).toBe('?signaler=1')
  })

  it('aucune à compléter : pas de bloc à droite ; une seule prête : au singulier ; aucune : « Aucune formation n’est prête »', async () => {
    for (const id of [1, 9, 3, 5, 7, 2]) await service.archiver(id)
    await afficherListe()
    expect(screen.getByRole('heading', { level: 2, name: '1 formation est prête' })).toBeTruthy()
    expect(cadre().querySelector('.fl-a-completer')).toBeNull()
    cleanup()
    await service.archiver(8)
    await afficherListe()
    expect(screen.getByRole('heading', { level: 2, name: 'Aucune formation n’est prête' })).toBeTruthy()
    expect(within(cadre()).getAllByRole('listitem').map(texte)).toEqual(['2 formations', '0 validée', '0 session en cours ou à venir'])
  })
})

describe('Cartes', () => {
  it('fond blanc sans bandeau : initiales sur la couleur du thème, sessions, nom, thème, durée, format et prix s’il existe', async () => {
    await afficherListe()
    const c = carte('Bureautique — initiation')
    expect(c.querySelector('.fc-top, .fc-art')).toBeNull()
    const initiales = c.querySelector('.fl-initiales')
    expect(initiales.textContent).toBe('BI')
    expect(initiales.getAttribute('aria-hidden')).toBe('true')
    // Dégradé de la maquette pour Bureautique, sur cette page seulement
    expect(initiales.style.backgroundImage).toBe(degrade(['#15803D', '#3F8F1F']))
    expect(carte('Business Analyst — les fondamentaux en contexte agile').querySelector('.fl-initiales').textContent).toBe('BA')
    expect(c.querySelector('.fl-theme').textContent).toBe('Bureautique')
    const etiquettes = within(c).getAllByRole('listitem').map((li) => li.textContent)
    expect(etiquettes.slice(0, 2)).toEqual(['14 h', 'Présentiel'])
    expect(etiquettes[2]).toMatch(/ €/)
    expect(within(carte('Sauveteur secouriste du travail (SST)')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['14 h', 'Présentiel'])
  })

  it('thème inconnu : la couleur prévue pour les autres thèmes', async () => {
    await service.enregistrerFormation({ title: 'Cuisine du monde', duree: '7', modalite: 'Présentiel', values: {}, others: [] }, 'brouillon')
    await afficherListe()
    const c = carte('Cuisine du monde')
    expect(c.querySelector('.fl-theme').textContent).toBe('Formation')
    expect(c.querySelector('.fl-initiales').style.backgroundImage).toBe(degrade(['#0F766E', '#4F46E5']))
  })

  it('statut : « Validée », ou les vrais éléments manquants (3 ou plus : leur nombre) ; brouillon et archivée en gris', async () => {
    await service.archiver(2)
    await afficherListe()
    expect(carte('Bureautique — initiation').querySelector('.fl-statut').textContent).toBe('Validée')
    expect(carte("Management d'équipe — niveau 2").querySelector('.fl-statut').textContent).toBe('4 éléments à compléter')
    expect(carte('Anglais professionnel').querySelector('.fl-statut').textContent).toBe('Brouillon')
    fireEvent.click(filtre('Archivées'))
    expect(carte('Excel avancé').querySelector('.fl-statut').textContent).toBe('Archivée')
  })

  it('« Programme non créé » seulement sur une formation validée sans programme ; elle ouvre sa création', async () => {
    const validee = await service.enregistrerFormation({ title: 'Cuisine du monde', duree: '7', modalite: 'Présentiel', values: {}, others: [] }, 'validee')
    const { router } = await afficherListe()
    // Jamais en plus des éléments manquants (à compléter), ni sur un brouillon sans programme
    const aCompleter = carte('Gestion de projet agile')
    expect(aCompleter.querySelector('.fl-statut').textContent).toBe('6 éléments à compléter')
    expect(within(aCompleter).queryByText('Programme non créé')).toBeNull()
    expect(within(carte('Sauveteur secouriste du travail (SST)')).queryByText('Programme non créé')).toBeNull()
    expect(within(carte('Excel avancé')).queryByText('Programme non créé')).toBeNull()
    fireEvent.click(within(carte('Cuisine du monde')).getByRole('button', { name: /Programme non créé/ }))
    expect(router.state.location.pathname).toBe(`/formations/${validee.id}/modifier`)
    expect(router.state.location.search).toContain('bloc=programme')
  })

  it('« Compléter → » pour une formation à compléter ou un brouillon (formulaire), « Voir la formation → » sinon (fiche)', async () => {
    const { router } = await afficherListe()
    for (const t of ['Gestion de projet agile', 'Anglais professionnel']) {
      expect(within(carte(t)).getByRole('button', { name: `Compléter : ${t}` })).toBeTruthy()
    }
    expect(within(carte('Excel avancé')).queryByRole('button', { name: /^Compléter/ })).toBeNull()
    fireEvent.click(within(carte("Management d'équipe — niveau 1")).getByRole('button', { name: "Voir la formation : Management d'équipe — niveau 1" }))
    expect(router.state.location.pathname).toBe('/formations/3')
    await router.navigate('/formations')
    await screen.findByRole('toolbar', { name: 'Filtrer par statut' })
    fireEvent.click(within(carte('Gestion de projet agile')).getByRole('button', { name: 'Compléter : Gestion de projet agile' }))
    expect(router.state.location.pathname).toBe('/formations/9/modifier')
    expect(router.state.location.search).toBe('?signaler=1')
  })

  it('un brouillon s’ouvre dans le formulaire, jamais dans la fiche (SCRUM-22) ; le nom complet au survol', async () => {
    const { router } = await afficherListe()
    const nom = screen.getByRole('button', { name: 'Anglais professionnel' })
    expect(nom.getAttribute('title')).toBe('Anglais professionnel')
    fireEvent.click(nom)
    expect(router.state.location.pathname).toBe('/formations/6/modifier')
  })

  it('sessions en grand : « en cours ou à venir » au survol et pour les lecteurs d’écran ; le bouton déroule leur liste', async () => {
    dateFixe()
    // Sessions aux dates fixes, dans le désordre : 1 passée, 1 en cours, 2 à venir
    for (const s of [['2027-03-14', '2027-03-14', 'Teams', ''], ['2026-10-01', '2026-10-02', 'Lyon', '10'],
      ['2027-01-11', '2027-01-12', 'Lyon', '12'], ['2026-11-07', '2026-11-09', 'Paris', '8']]) {
      await service.ajouterSession(2, { debut: s[0], fin: s[1], lieu: s[2], places: s[3] })
    }
    await afficherListe()
    const aucune = within(carte('Anglais professionnel')).getByRole('button', { name: '0 session en cours ou à venir pour Anglais professionnel' })
    expect(aucune.textContent).toBe('0session')
    expect(aucune.getAttribute('title')).toBe('session en cours ou à venir')
    expect(aucune.disabled).toBe(true)
    const bouton = within(carte('Excel avancé')).getByRole('button', { name: '3 sessions en cours ou à venir pour Excel avancé' })
    expect(bouton.textContent).toBe('3sessions')
    expect(bouton.getAttribute('title')).toBe('sessions en cours ou à venir')
    fireEvent.click(bouton)
    const dialogue = screen.getByRole('dialog', { name: 'Sessions en cours et à venir' })
    expect(within(dialogue).getByText('« Excel avancé » · 3 sessions')).toBeTruthy()
    const lignes = within(dialogue).getAllByRole('row').slice(1).map((tr) => Array.from(tr.cells).map((td) => td.textContent))
    expect(lignes).toEqual([
      ['En cours', 'du 07/11/2026au 09/11/2026', '3 jours', 'Paris', '8'],
      ['À venir', 'du 11/01/2027au 12/01/2027', '2 jours', 'Lyon', '12'],
      ['À venir', '14/03/2027', '1 jour', 'Teams', '—'],
    ])
    fireEvent.click(within(dialogue).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('menu « ··· » : Modifier, Archiver et Supprimer, sans action ajoutée ; Modifier ouvre le formulaire (SCRUM-21, SCRUM-23)', async () => {
    const { router } = await afficherListe()
    const c = carte('Prise de parole en public')
    fireEvent.click(within(c).getByRole('button', { name: /Plus d’actions/ }))
    const items = within(c).getAllByRole('menuitem')
    expect(items.map((b) => b.textContent)).toEqual(['Modifier', 'Archiver', 'Supprimer'])
    fireEvent.click(items[0])
    expect(router.state.location.pathname).toBe('/formations/5/modifier')
  })
})

describe('Cartes / Liste', () => {
  it('Cartes par défaut ; « Liste » : tableau Formation, Durée et format, Prix, Sessions, Statut, Action, dans le même ordre', async () => {
    dateFixe()
    const { container, router } = await afficherListe()
    const vues = within(screen.getByRole('group', { name: 'Affichage' })).getAllByRole('button')
    expect(vues.map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Cartes', 'true'], ['Liste', 'false']])
    expect(container.querySelectorAll('article.fl-carte')).toHaveLength(9)
    const ordre = titres(container)
    fireEvent.click(vues[1])
    expect(vues[1].getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('article')).toBeNull()
    const tableau = screen.getByRole('table')
    expect(within(tableau).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Formation', 'Durée et format', 'Prix', 'Sessions', 'Statut', 'Action'])
    expect(titres(container)).toEqual(ordre)
    const ligne = carte('Bureautique — initiation')
    expect(Array.from(ligne.cells).map((td) => td.textContent).slice(0, 2)).toEqual(['BIBureautique — initiationBureautique', '14 h · Présentiel'])
    expect(ligne.cells[3].textContent).toBe('3sessions')
    expect(ligne.cells[4].textContent).toBe('Validée')
    expect(carte('Sauveteur secouriste du travail (SST)').cells[2].textContent).toBe('—')
    fireEvent.click(within(carte('Gestion de projet agile')).getByRole('button', { name: 'Compléter : Gestion de projet agile' }))
    expect(router.state.location.pathname).toBe('/formations/9/modifier')
  })

  it('en vue Liste, le menu « ··· », la recherche et le cas vide marchent aussi', async () => {
    const { container } = await afficherListe()
    fireEvent.click(screen.getByRole('button', { name: 'Liste' }))
    const ligne = carte('Excel avancé')
    fireEvent.click(within(ligne).getByRole('button', { name: /Plus d’actions/ }))
    expect(within(ligne).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Modifier', 'Archiver', 'Supprimer'])
    recherche('zzz')
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('Aucune formation ici')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Tout afficher' }))
    expect(titres(container)).toHaveLength(9)
  })
})

// SCRUM-23 : archiver, restaurer, supprimer
const menu = (titre, action) => {
  const c = carte(titre)
  fireEvent.click(within(c).getByRole('button', { name: /Plus d’actions/ }))
  fireEvent.click(within(c).getByRole('menuitem', { name: action }))
}

describe('Archiver, restaurer, supprimer (SCRUM-23)', () => {
  it('archiver : confirmation, puis la formation quitte « Toutes » pour « Archivées »', async () => {
    const { container } = await afficherListe()
    menu('Excel avancé', 'Archiver')
    fireEvent.click(await screen.findByRole('button', { name: 'Archiver' }))
    await waitFor(() => expect(titres(container)).not.toContain('Excel avancé'))
    expect(filtre('Toutes').textContent).toBe('Toutes8')
    expect(filtre('Archivées').textContent).toBe('Archivées1')
    fireEvent.click(filtre('Archivées'))
    expect(titres(container)).toEqual(['Excel avancé'])
    expect(within(carte('Excel avancé')).getByText('Archivée')).toBeTruthy()
    expect((await service.obtenirFormation(2)).statut).toBe('archivee')
  })

  it('une formation archivée a le bouton « Restaurer » et pas « Modifier » ; restaurer la remet en brouillon', async () => {
    await service.archiver(2)
    const { container } = await afficherListe()
    fireEvent.click(filtre('Archivées'))
    const c = carte('Excel avancé')
    fireEvent.click(within(c).getByRole('button', { name: /Plus d’actions/ }))
    expect(within(c).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Restaurer', 'Supprimer'])
    // « Restaurer » est dans le menu ; le bouton principal d'une archivée est « Voir la formation »
    expect(within(c).getByRole('button', { name: 'Voir la formation : Excel avancé' })).toBeTruthy()
    fireEvent.click(within(c).getByRole('menuitem', { name: 'Restaurer' }))
    await waitFor(() => expect(titres(container)).toEqual([]))
    expect((await service.obtenirFormation(2)).statut).toBe('brouillon')
    fireEvent.click(filtre('Brouillons'))
    expect(titres(container)).toContain('Excel avancé')
  })

  it('supprimer : le bouton ne s’active qu’en tapant « supprimer », puis la formation disparaît', async () => {
    const { container } = await afficherListe()
    menu('Excel avancé', 'Supprimer')
    const dialogue = await screen.findByRole('dialog')
    expect(within(dialogue).getByText('Cette action est définitive. La formation et toutes ses informations seront supprimées et ne pourront pas être récupérées.')).toBeTruthy()
    const bouton = within(dialogue).getByRole('button', { name: 'Supprimer' })
    expect(bouton.disabled).toBe(true)
    fireEvent.change(within(dialogue).getByLabelText(/Pour confirmer la suppression/), { target: { value: 'oui' } })
    expect(bouton.disabled).toBe(true)
    fireEvent.change(within(dialogue).getByLabelText(/Pour confirmer la suppression/), { target: { value: ' Supprimer ' } })
    expect(bouton.disabled).toBe(false)
    fireEvent.click(bouton)
    await waitFor(() => expect(titres(container)).not.toContain('Excel avancé'))
    await expect(service.obtenirFormation(2)).rejects.toMatchObject({ code: 'INTROUVABLE' })
  })

  it('« Annuler » ne supprime rien', async () => {
    await afficherListe()
    menu('Excel avancé', 'Supprimer')
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await service.obtenirFormation(2)).title).toBe('Excel avancé')
  })

  it('une formation avec des sessions doit d’abord être archivée : message et proposition d’archiver', async () => {
    const { container } = await afficherListe()
    menu('Prise de parole en public', 'Supprimer')
    expect(await screen.findByRole('heading', { name: 'Suppression impossible' })).toBeTruthy()
    expect(screen.getByText(/a 1 session : elle doit d'abord être archivée/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Archiver la formation' }))
    await waitFor(() => expect(titres(container)).not.toContain('Prise de parole en public'))
    // Archivée, elle peut être supprimée
    fireEvent.click(filtre('Archivées'))
    menu('Prise de parole en public', 'Supprimer')
    expect(await screen.findByLabelText(/Pour confirmer la suppression/)).toBeTruthy()
  })
})

describe('Liste : erreur de chargement', () => {
  it('personne n’est connecté : le message et le lien « Se connecter »', async () => {
    const espion = vi.spyOn(service, 'listerFormations').mockRejectedValue(new service.ErreurMetier('NON_CONNECTE', "Vous n'êtes pas connecté."))
    onTestFinished(() => espion.mockRestore())
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/formations'] })} />)
    expect((await screen.findByRole('alert')).textContent).toBe("Vous n'êtes pas connecté. Se connecter")
    expect(screen.getByRole('link', { name: 'Se connecter' }).getAttribute('href')).toBe('/se-connecter')
  })
})

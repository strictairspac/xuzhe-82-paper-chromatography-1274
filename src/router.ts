import { createRouter, createWebHistory } from 'vue-router'
import Overview from './pages/Overview.vue'
import Records from './pages/Records.vue'
import Workbench from './pages/Workbench.vue'
import Handoff from './pages/Handoff.vue'
import { routes } from './core/workspace'

export default createRouter({
  history: createWebHistory(),
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) return savedPosition
    if (_to.hash) return { el: _to.hash, top: 0 }
    return { top: 0 }
  },
  routes: [
    { path: routes[0], component: Overview },
    { path: routes[1], component: Records },
    { path: routes[2], component: Workbench },
    { path: routes[3], component: Handoff },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

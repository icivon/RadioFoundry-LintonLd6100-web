// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { createRouter, createWebHistory } from "vue-router";

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    {
      path: "/",
      name: "home",
      component: () => import("../pages/HomePage.vue"),
    },
    {
      path: "/features",
      name: "features",
      component: () => import("../pages/FeaturesPage.vue"),
    },
    {
      path: "/manual",
      name: "manual",
      component: () => import("../pages/ManualPage.vue"),
    },
    {
      path: "/flash",
      name: "flash",
      component: () => import("../pages/FlashPage.vue"),
    },
    {
      path: "/cps",
      name: "cps",
      component: () => import("../pages/CpsPage.vue"),
    },
    {
      path: "/tools",
      name: "tools",
      component: () => import("../pages/ToolsPage.vue"),
    },
    {
      path: "/screens",
      name: "screens",
      component: () => import("../pages/ScreensPage.vue"),
    },
    {
      path: "/about",
      name: "about",
      component: () => import("../pages/AboutPage.vue"),
    },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

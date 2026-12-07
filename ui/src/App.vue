<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, provide, ref, watch } from 'vue';
import NewTaskForm from './components/NewTaskForm.vue';
import Sidebar from './components/Sidebar.vue';
import StatusDropdown from './components/StatusDropdown.vue';
import StatusTabs from './components/StatusTabs.vue';
import TaskDetail from './components/TaskDetail.vue';
import TaskTree from './components/TaskTree.vue';
import { createHttpApi } from './api';
import { createStore } from './store';
import { currentPath, navigate, onPathChange, parseRoute, type Route } from './router';

/**
 * The shell (v0.3 redesign): sidebar (views + projects) / main list / detail
 * panel. The store is provided so tree rows and the panel mutate shared data
 * without emit chains; the api transport is injectable for tests. Deep links
 * (/ui/tasks/:id) open the panel directly over the list.
 */

const injectedStore = inject<ReturnType<typeof createStore> | undefined>('store', undefined);
const apiBase = inject<string>('apiBase', '');
const detailPollMs = inject<number | undefined>('detailPollMs', undefined);
const store = injectedStore ?? createStore({ api: createHttpApi(apiBase) });
provide('store', store);

// The route parses from the URL at setup — deep links open the panel on
// first paint; pushState/popstate keep in-app navigation in sync.
const route = ref<Route>(parseRoute(currentPath()));
const unsubscribe = onPathChange((path) => {
  route.value = parseRoute(path);
});

onMounted(() => store.start());
onUnmounted(() => {
  store.stop();
  unsubscribe();
});

const detailId = computed(() => (route.value.name === 'task' ? route.value.id : null));
const listElement = ref<HTMLElement | null>(null);
let listScrollTop = 0;

const emptyState = computed(() => {
  if (store.state.query.trim() !== '') {
    return { title: 'No matching tasks', description: 'Try a different search or clear it to see this view.', action: 'Clear search' };
  }
  if (store.state.view !== 'open') {
    return {
      title: store.state.view === 'today' ? 'Nothing due today' : 'No blocked tasks',
      description: 'Other tasks may still be available in Tasks.',
      action: 'View tasks',
    };
  }
  if (store.state.status.tab !== 'open' || store.state.status.statuses !== null) {
    return { title: 'No tasks with these statuses', description: 'Reset the status selection to see open tasks.', action: 'Reset status' };
  }
  return { title: 'No tasks here yet', description: 'Capture a task in the selected Project to get started.', action: 'Add a task' };
});

function emptyAction(): void {
  if (store.state.query.trim() !== '') {
    store.setQuery('');
  } else if (store.state.view !== 'open') {
    store.setView('open');
  } else if (store.state.status.tab !== 'open' || store.state.status.statuses !== null) {
    store.resetStatusFilters();
  } else {
    listElement.value?.querySelector<HTMLInputElement>('.quick-add-title')?.focus();
  }
}

function rememberListScroll(): void {
  if (listElement.value && getComputedStyle(listElement.value).display !== 'none') {
    listScrollTop = listElement.value.scrollTop;
  }
}

watch(detailId, async (id, previousId) => {
  if (id !== null && previousId === null) {
    rememberListScroll();
  } else if (id === null && previousId !== null) {
    await nextTick();
    if (listElement.value) {
      listElement.value.scrollTop = listScrollTop;
    }
  }
});
</script>

<template>
  <div class="layout">
    <Sidebar
      :view="store.state.view"
      :scope="store.state.scope"
      :counts="store.counts.value"
      :projects="store.state.projects"
      @set-view="store.setView"
      @set-scope="store.setScope"
      @created="store.refresh()"
    />

    <main ref="listElement" class="main">
      <div class="list-toolbar">
        <StatusTabs
          :tab="store.state.status.tab"
          :view="store.state.view"
          :tasks="store.state.tasks"
          :scope="store.state.scope"
          :now="store.state.lastSync ?? 0"
          @change="store.setStatusTab"
        />
        <StatusDropdown
          :status="store.state.status"
          :tasks="store.state.tasks"
          :scope="store.state.scope"
          :now="store.state.lastSync ?? 0"
          @toggle-status="store.toggleStatusInFilter"
          @set-show-hidden="store.setShowHidden"
        />
        <input
          class="search-box"
          type="search"
          placeholder="Search tasks…"
          aria-label="Search tasks"
          :value="store.state.query"
          @input="store.setQuery(($event.target as HTMLInputElement).value)"
        />
      </div>

      <NewTaskForm :scope="store.state.scope" @created="store.refresh()" />

      <main class="list">
        <p v-if="store.state.loading && store.state.lastSync === null" class="list-state">Loading…</p>
        <p v-else-if="store.state.error" class="list-state error" role="alert">{{ store.state.error }}</p>
        <div v-else-if="store.tree.value.length === 0" class="list-state">
          <h2>{{ emptyState.title }}</h2>
          <p>{{ emptyState.description }}</p>
          <button type="button" @click="emptyAction">{{ emptyState.action }}</button>
        </div>
        <TaskTree v-else :nodes="store.tree.value" :now="store.state.lastSync ?? 0" />
      </main>
    </main>

    <aside v-if="detailId !== null" class="detail-panel">
      <div class="panel-head">
        <button type="button" class="panel-back" @click="navigate('/ui')">← Back to tasks</button>
        <button type="button" class="panel-close" aria-label="Close task detail" @click="navigate('/ui')">✕</button>
      </div>
      <div class="panel-body">
        <TaskDetail :id="detailId" :poll-ms="detailPollMs ?? 5000" @mutated="store.refresh()" />
      </div>
    </aside>
  </div>
</template>

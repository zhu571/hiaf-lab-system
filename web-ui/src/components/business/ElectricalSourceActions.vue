<template>
  <div class="source-connection-actions" role="group" :aria-label="t('electrical.sourceControls')">
    <el-button
      size="small"
      type="primary"
      plain
      :loading="busy === 'connect'"
      :disabled="busy !== '' || !canConnect"
      @click="$emit('connect')"
    >
      {{ busy === 'connect' ? t('electrical.sourceConnecting') : t('electrical.connectSource') }}
    </el-button>
    <el-button
      size="small"
      type="danger"
      plain
      :loading="busy === 'disconnect'"
      :disabled="busy !== '' || !canDisconnect"
      @click="$emit('disconnect')"
    >
      {{ busy === 'disconnect' ? t('electrical.sourceDisconnecting') : t('electrical.disconnectSource') }}
    </el-button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{
  busy: '' | 'connect' | 'disconnect'
  canConnect: boolean
  canDisconnect: boolean
}>()

defineEmits<{
  connect: []
  disconnect: []
}>()

const { t } = useI18n()
</script>

<style scoped>
.source-connection-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}

.source-connection-actions :deep(.el-button) {
  margin-left: 0;
}
</style>

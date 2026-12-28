/** 从操作系统拖入文件（区别于应用内的待办拖拽） */
export function isFileDrag(dataTransfer: DataTransfer): boolean {
  return dataTransfer.types.includes('Files')
}

export function droppedPaths(dataTransfer: DataTransfer): string[] {
  return Array.from(dataTransfer.files, (file) => window.api.files.pathOf(file)).filter(Boolean)
}

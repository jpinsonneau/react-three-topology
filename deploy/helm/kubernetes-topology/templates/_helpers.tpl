{{- define "kubernetes-topology.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- define "kubernetes-topology.fullname" -}}
{{- if .Values.fullnameOverride }}{{ .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}{{- else }}{{ include "kubernetes-topology.name" . | trunc 63 | trimSuffix "-" }}{{- end }}
{{- end }}
{{- define "kubernetes-topology.labels" -}}
app.kubernetes.io/name: {{ include "kubernetes-topology.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: kubernetes-topology
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version | replace "+" "_" }}
{{- end }}
{{- define "kubernetes-topology.selectorLabels" -}}
app.kubernetes.io/name: {{ include "kubernetes-topology.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
{{- define "kubernetes-topology.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}{{ default (include "kubernetes-topology.fullname" .) .Values.serviceAccount.name }}{{ else }}{{ default "default" .Values.serviceAccount.name }}{{ end }}
{{- end }}
{{- define "kubernetes-topology.servingSecretName" -}}
{{- default (printf "%s-serving-cert" (include "kubernetes-topology.fullname" .)) .Values.servingCertificate.secretName }}
{{- end }}

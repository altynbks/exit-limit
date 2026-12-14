FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /exit-limit .
FROM alpine:3.23
RUN apk add --no-cache ca-certificates
COPY --from=build /exit-limit /exit-limit
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/exit-limit"]

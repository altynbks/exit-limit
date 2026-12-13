FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod *.go ./
COPY web ./web
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /scan .
FROM alpine:3.23
RUN apk add --no-cache ca-certificates
COPY --from=build /scan /scan
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/scan"]

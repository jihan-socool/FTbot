# syntax=docker/dockerfile:1
# Built from relay/ alone: docker build -t ftbot-relay relay/
FROM golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e AS build
WORKDIR /src
COPY go/go.mod go/go.sum ./
RUN go mod download
COPY go/*.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /ftbot-relay .

# Nothing but the program: no shell, no package manager, no runtime. It is root-owned, so the relay cannot change it.
FROM scratch
COPY --from=build /ftbot-relay /ftbot-relay
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/ftbot-relay"]

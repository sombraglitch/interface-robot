// GENERATED — do not edit by hand. Run `bun run build:client`
// (or `bun ./scripts/generate-field-props.ts`) to regenerate.
// Input attributes for each action's request fields, read from the
// same Zod schemas the server enforces.

export const FIELDS = {
  "speakReply": {
    "text": {
      "name": "text",
      "minLength": 1,
      "required": true,
      "maxLength": 1500
    }
  },
  "chatReply": {
    "message": {
      "name": "message",
      "minLength": 1,
      "required": true,
      "maxLength": 1000
    },
    "history": {
      "question": {
        "name": "question",
        "minLength": 1,
        "maxLength": 500
      },
      "answer": {
        "name": "answer",
        "minLength": 1,
        "maxLength": 1200
      }
    }
  },
  "getMap": {},
  "seedMap": {},
  "saveMap": {
    "map": {
      "version": {
        "name": "version",
        "type": "number",
        "step": 1,
        "min": 1,
        "max": 99
      },
      "nodes": {
        "id": {
          "name": "id",
          "minLength": 1,
          "maxLength": 64
        },
        "label": {
          "name": "label",
          "minLength": 1,
          "maxLength": 80
        },
        "kind": {
          "name": "kind"
        },
        "detail": {
          "name": "detail",
          "maxLength": 1200
        },
        "text": {
          "name": "text",
          "maxLength": 20000
        },
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": -4000,
          "max": 8000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": -4000,
          "max": 8000
        }
      },
      "edges": {
        "from": {
          "name": "from",
          "minLength": 1,
          "maxLength": 64
        },
        "to": {
          "name": "to",
          "minLength": 1,
          "maxLength": 64
        },
        "label": {
          "name": "label",
          "maxLength": 60
        }
      }
    }
  },
  "resetMap": {},
  "quickReply": {
    "message": {
      "name": "message",
      "minLength": 1,
      "required": true,
      "maxLength": 500
    },
    "history": {
      "question": {
        "name": "question",
        "minLength": 1,
        "maxLength": 500
      },
      "answer": {
        "name": "answer",
        "minLength": 1,
        "maxLength": 1200
      }
    }
  },
  "askAboutRegion": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "question": {
      "name": "question",
      "minLength": 1,
      "required": true,
      "maxLength": 500
    },
    "history": {
      "question": {
        "name": "question",
        "minLength": 1,
        "maxLength": 500
      },
      "answer": {
        "name": "answer",
        "minLength": 1,
        "maxLength": 1200
      }
    },
    "facing": {
      "name": "facing"
    }
  },
  "askAboutScene": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "question": {
      "name": "question",
      "minLength": 1,
      "required": true,
      "maxLength": 500
    },
    "history": {
      "question": {
        "name": "question",
        "minLength": 1,
        "maxLength": 500
      },
      "answer": {
        "name": "answer",
        "minLength": 1,
        "maxLength": 1200
      }
    },
    "facing": {
      "name": "facing"
    }
  },
  "analyzeMedia": {
    "kind": {
      "name": "kind"
    },
    "fileName": {
      "name": "fileName",
      "minLength": 1,
      "required": true,
      "maxLength": 200
    },
    "frames": {
      "dataBase64": {
        "name": "dataBase64",
        "minLength": 100,
        "maxLength": 3000000
      },
      "mimeType": {
        "name": "mimeType"
      }
    },
    "question": {
      "name": "question",
      "minLength": 1,
      "maxLength": 500
    },
    "history": {
      "question": {
        "name": "question",
        "minLength": 1,
        "maxLength": 500
      },
      "answer": {
        "name": "answer",
        "minLength": 1,
        "maxLength": 1200
      }
    },
    "audioFacts": {
      "durationSec": {
        "name": "durationSec",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 86400
      },
      "format": {
        "name": "format",
        "minLength": 1,
        "maxLength": 60
      }
    }
  },
  "analyzeFrame": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "facing": {
      "name": "facing"
    },
    "tracks": {
      "id": {
        "name": "id",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "num": {
        "name": "num",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 40
      },
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      }
    },
    "worldObjects": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "kind": {
        "name": "kind"
      },
      "color": {
        "name": "color"
      },
      "gx": {
        "name": "gx",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gy": {
        "name": "gy",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gz": {
        "name": "gz",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1.5
      },
      "label": {
        "name": "label",
        "maxLength": 40
      }
    },
    "gridState": {
      "name": "gridState"
    },
    "cameraState": {
      "feed": {
        "name": "feed"
      },
      "feedHidden": {
        "name": "feedHidden"
      },
      "torchOn": {
        "name": "torchOn"
      },
      "torchSupported": {
        "name": "torchSupported"
      }
    },
    "targeting": {
      "active": {
        "name": "active"
      },
      "targets": {
        "key": {
          "name": "key",
          "minLength": 1,
          "maxLength": 24
        },
        "title": {
          "name": "title",
          "minLength": 1,
          "maxLength": 48
        },
        "detail": {
          "name": "detail",
          "maxLength": 160
        },
        "color": {
          "name": "color"
        },
        "trackId": {
          "name": "trackId",
          "type": "number",
          "step": 1
        }
      }
    },
    "trackingOn": {
      "name": "trackingOn"
    },
    "activeTracker": {
      "name": "activeTracker"
    }
  },
  "analyzeSection": {
    "frames": {
      "dataBase64": {
        "name": "dataBase64",
        "minLength": 100,
        "maxLength": 4000000
      },
      "mimeType": {
        "name": "mimeType"
      },
      "atSec": {
        "name": "atSec",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 15
      }
    },
    "sectionSecs": {
      "name": "sectionSecs",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 3,
      "max": 15
    },
    "lastFrame": {
      "atSec": {
        "name": "atSec",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 15
      },
      "stillIndex": {
        "name": "stillIndex",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 4
      }
    },
    "facing": {
      "name": "facing"
    },
    "tracks": {
      "id": {
        "name": "id",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "num": {
        "name": "num",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 40
      },
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      }
    },
    "worldObjects": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "kind": {
        "name": "kind"
      },
      "color": {
        "name": "color"
      },
      "gx": {
        "name": "gx",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gy": {
        "name": "gy",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gz": {
        "name": "gz",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1.5
      },
      "label": {
        "name": "label",
        "maxLength": 40
      }
    },
    "gridState": {
      "name": "gridState"
    },
    "cameraState": {
      "feed": {
        "name": "feed"
      },
      "feedHidden": {
        "name": "feedHidden"
      },
      "torchOn": {
        "name": "torchOn"
      },
      "torchSupported": {
        "name": "torchSupported"
      }
    },
    "targeting": {
      "active": {
        "name": "active"
      },
      "targets": {
        "key": {
          "name": "key",
          "minLength": 1,
          "maxLength": 24
        },
        "title": {
          "name": "title",
          "minLength": 1,
          "maxLength": 48
        },
        "detail": {
          "name": "detail",
          "maxLength": 160
        },
        "color": {
          "name": "color"
        },
        "trackId": {
          "name": "trackId",
          "type": "number",
          "step": 1
        }
      }
    },
    "trackingOn": {
      "name": "trackingOn"
    },
    "activeTracker": {
      "name": "activeTracker"
    },
    "audio": {
      "perSecond": {
        "name": "perSecond",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1
      },
      "lowShare": {
        "name": "lowShare",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1
      },
      "midShare": {
        "name": "midShare",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1
      },
      "highShare": {
        "name": "highShare",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1
      }
    }
  },
  "identifyItem": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    }
  },
  "reactToNoticed": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "detectorLabel": {
      "name": "detectorLabel",
      "maxLength": 60
    },
    "reason": {
      "name": "reason"
    },
    "facing": {
      "name": "facing"
    }
  },
  "drawFrame": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "tracks": {
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "id": {
        "name": "id",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "num": {
        "name": "num",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 40
      }
    },
    "annotations": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "shape": {
        "name": "shape"
      },
      "color": {
        "name": "color"
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 60
      },
      "note": {
        "name": "note",
        "maxLength": 200
      },
      "anchorTrackIds": {
        "name": "anchorTrackIds",
        "type": "number",
        "step": 1
      },
      "bodyPart": {
        "name": "bodyPart"
      },
      "bodyIndex": {
        "name": "bodyIndex",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 3
      },
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": -600,
        "max": 1600
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": -600,
        "max": 1600
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": -1600,
        "max": 1600
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": -1600,
        "max": 1600
      }
    },
    "slots": {
      "html": {
        "name": "html",
        "maxLength": 24000
      },
      "css": {
        "name": "css",
        "maxLength": 16000
      },
      "js": {
        "name": "js",
        "maxLength": 24000
      }
    },
    "focusTrackId": {
      "name": "focusTrackId",
      "type": "number",
      "step": 1
    },
    "instruction": {
      "name": "instruction",
      "minLength": 1,
      "maxLength": 300
    },
    "bodyParts": {
      "face": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        }
      },
      "hands": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "fingertips": {
          "x": {
            "name": "x",
            "type": "number",
            "step": "any",
            "min": 0,
            "max": 1000
          },
          "y": {
            "name": "y",
            "type": "number",
            "step": "any",
            "min": 0,
            "max": 1000
          }
        },
        "pinching": {
          "name": "pinching"
        }
      },
      "pose": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "joints": {
          "nose": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftShoulder": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightShoulder": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftElbow": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightElbow": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftWrist": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightWrist": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftHip": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightHip": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftKnee": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightKnee": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftAnkle": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightAnkle": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          }
        }
      }
    },
    "facing": {
      "name": "facing"
    },
    "memory": {
      "name": "memory",
      "minLength": 1,
      "maxLength": 300
    },
    "worldObjects": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "kind": {
        "name": "kind"
      },
      "color": {
        "name": "color"
      },
      "gx": {
        "name": "gx",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gy": {
        "name": "gy",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gz": {
        "name": "gz",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1.5
      },
      "label": {
        "name": "label",
        "maxLength": 40
      }
    },
    "gridState": {
      "name": "gridState"
    },
    "cameraState": {
      "feed": {
        "name": "feed"
      },
      "feedHidden": {
        "name": "feedHidden"
      },
      "torchOn": {
        "name": "torchOn"
      },
      "torchSupported": {
        "name": "torchSupported"
      }
    },
    "targeting": {
      "active": {
        "name": "active"
      },
      "targets": {
        "key": {
          "name": "key",
          "minLength": 1,
          "maxLength": 24
        },
        "title": {
          "name": "title",
          "minLength": 1,
          "maxLength": 48
        },
        "detail": {
          "name": "detail",
          "maxLength": 160
        },
        "color": {
          "name": "color"
        },
        "trackId": {
          "name": "trackId",
          "type": "number",
          "step": 1
        }
      }
    },
    "trackingOn": {
      "name": "trackingOn"
    },
    "activeTracker": {
      "name": "activeTracker"
    },
    "stage": {
      "w": {
        "name": "w",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 10000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 10000
      }
    }
  },
  "placeOverlay": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "tracks": {
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "id": {
        "name": "id",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "num": {
        "name": "num",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 40
      }
    },
    "annotations": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "shape": {
        "name": "shape"
      },
      "color": {
        "name": "color"
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 60
      },
      "note": {
        "name": "note",
        "maxLength": 200
      },
      "anchorTrackIds": {
        "name": "anchorTrackIds",
        "type": "number",
        "step": 1
      },
      "bodyPart": {
        "name": "bodyPart"
      },
      "bodyIndex": {
        "name": "bodyIndex",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 3
      },
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": -600,
        "max": 1600
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": -600,
        "max": 1600
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": -1600,
        "max": 1600
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": -1600,
        "max": 1600
      }
    },
    "slots": {
      "html": {
        "name": "html",
        "maxLength": 24000
      },
      "css": {
        "name": "css",
        "maxLength": 16000
      },
      "js": {
        "name": "js",
        "maxLength": 24000
      }
    },
    "focusTrackId": {
      "name": "focusTrackId",
      "type": "number",
      "step": 1
    },
    "bodyParts": {
      "face": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        }
      },
      "hands": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "fingertips": {
          "x": {
            "name": "x",
            "type": "number",
            "step": "any",
            "min": 0,
            "max": 1000
          },
          "y": {
            "name": "y",
            "type": "number",
            "step": "any",
            "min": 0,
            "max": 1000
          }
        },
        "pinching": {
          "name": "pinching"
        }
      },
      "pose": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "joints": {
          "nose": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftShoulder": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightShoulder": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftElbow": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightElbow": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftWrist": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightWrist": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftHip": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightHip": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftKnee": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightKnee": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftAnkle": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightAnkle": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          }
        }
      }
    },
    "facing": {
      "name": "facing"
    },
    "memory": {
      "name": "memory",
      "minLength": 1,
      "maxLength": 300
    },
    "worldObjects": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "kind": {
        "name": "kind"
      },
      "color": {
        "name": "color"
      },
      "gx": {
        "name": "gx",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gy": {
        "name": "gy",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gz": {
        "name": "gz",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1.5
      },
      "label": {
        "name": "label",
        "maxLength": 40
      }
    },
    "gridState": {
      "name": "gridState"
    },
    "cameraState": {
      "feed": {
        "name": "feed"
      },
      "feedHidden": {
        "name": "feedHidden"
      },
      "torchOn": {
        "name": "torchOn"
      },
      "torchSupported": {
        "name": "torchSupported"
      }
    },
    "targeting": {
      "active": {
        "name": "active"
      },
      "targets": {
        "key": {
          "name": "key",
          "minLength": 1,
          "maxLength": 24
        },
        "title": {
          "name": "title",
          "minLength": 1,
          "maxLength": 48
        },
        "detail": {
          "name": "detail",
          "maxLength": 160
        },
        "color": {
          "name": "color"
        },
        "trackId": {
          "name": "trackId",
          "type": "number",
          "step": 1
        }
      }
    },
    "trackingOn": {
      "name": "trackingOn"
    },
    "activeTracker": {
      "name": "activeTracker"
    },
    "stage": {
      "w": {
        "name": "w",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 10000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 10000
      }
    },
    "history": {
      "question": {
        "name": "question",
        "minLength": 1,
        "maxLength": 500
      },
      "answer": {
        "name": "answer",
        "minLength": 1,
        "maxLength": 1200
      }
    },
    "instruction": {
      "name": "instruction",
      "minLength": 1,
      "required": true,
      "maxLength": 300
    },
    "followUp": {
      "name": "followUp"
    },
    "chainStep": {
      "name": "chainStep",
      "type": "number",
      "step": 1,
      "min": 2,
      "max": 8
    },
    "chainTotal": {
      "name": "chainTotal",
      "type": "number",
      "step": 1,
      "min": 2,
      "max": 8
    },
    "chainOriginal": {
      "name": "chainOriginal",
      "minLength": 1,
      "maxLength": 300
    },
    "chainIntro": {
      "name": "chainIntro"
    },
    "detailHint": {
      "name": "detailHint"
    },
    "look": {
      "reason": {
        "name": "reason"
      },
      "triggerLabel": {
        "name": "triggerLabel",
        "maxLength": 60
      },
      "triggerReason": {
        "name": "triggerReason"
      },
      "captureId": {
        "name": "captureId",
        "type": "number",
        "step": 1,
        "min": 1
      }
    }
  },
  "webSearch": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "tracks": {
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000
      },
      "id": {
        "name": "id",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "num": {
        "name": "num",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 40
      }
    },
    "annotations": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "shape": {
        "name": "shape"
      },
      "color": {
        "name": "color"
      },
      "label": {
        "name": "label",
        "minLength": 1,
        "maxLength": 60
      },
      "note": {
        "name": "note",
        "maxLength": 200
      },
      "anchorTrackIds": {
        "name": "anchorTrackIds",
        "type": "number",
        "step": 1
      },
      "bodyPart": {
        "name": "bodyPart"
      },
      "bodyIndex": {
        "name": "bodyIndex",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 3
      },
      "x": {
        "name": "x",
        "type": "number",
        "step": "any",
        "min": -600,
        "max": 1600
      },
      "y": {
        "name": "y",
        "type": "number",
        "step": "any",
        "min": -600,
        "max": 1600
      },
      "w": {
        "name": "w",
        "type": "number",
        "step": "any",
        "min": -1600,
        "max": 1600
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": "any",
        "min": -1600,
        "max": 1600
      }
    },
    "slots": {
      "html": {
        "name": "html",
        "maxLength": 24000
      },
      "css": {
        "name": "css",
        "maxLength": 16000
      },
      "js": {
        "name": "js",
        "maxLength": 24000
      }
    },
    "focusTrackId": {
      "name": "focusTrackId",
      "type": "number",
      "step": 1
    },
    "bodyParts": {
      "face": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        }
      },
      "hands": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "fingertips": {
          "x": {
            "name": "x",
            "type": "number",
            "step": "any",
            "min": 0,
            "max": 1000
          },
          "y": {
            "name": "y",
            "type": "number",
            "step": "any",
            "min": 0,
            "max": 1000
          }
        },
        "pinching": {
          "name": "pinching"
        }
      },
      "pose": {
        "x": {
          "name": "x",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "y": {
          "name": "y",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "w": {
          "name": "w",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "h": {
          "name": "h",
          "type": "number",
          "step": "any",
          "min": 0,
          "max": 1000
        },
        "joints": {
          "nose": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftShoulder": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightShoulder": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftElbow": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightElbow": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftWrist": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightWrist": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftHip": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightHip": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftKnee": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightKnee": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "leftAnkle": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          },
          "rightAnkle": {
            "x": {
              "name": "x",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            },
            "y": {
              "name": "y",
              "type": "number",
              "step": "any",
              "min": 0,
              "max": 1000
            }
          }
        }
      }
    },
    "facing": {
      "name": "facing"
    },
    "worldObjects": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 40
      },
      "kind": {
        "name": "kind"
      },
      "color": {
        "name": "color"
      },
      "gx": {
        "name": "gx",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gy": {
        "name": "gy",
        "type": "number",
        "step": "any",
        "min": -2.5,
        "max": 2.5
      },
      "gz": {
        "name": "gz",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1.5
      },
      "label": {
        "name": "label",
        "maxLength": 40
      }
    },
    "gridState": {
      "name": "gridState"
    },
    "stage": {
      "w": {
        "name": "w",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 10000
      },
      "h": {
        "name": "h",
        "type": "number",
        "step": 1,
        "min": 0,
        "max": 10000
      }
    },
    "query": {
      "name": "query",
      "minLength": 1,
      "required": true,
      "maxLength": 300
    }
  },
  "listHistory": {
    "limit": {
      "name": "limit",
      "type": "number",
      "step": 1,
      "min": 1,
      "max": 100
    }
  },
  "deleteHistoryEntry": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "saveCapture": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    }
  },
  "saveProofCapture": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "label": {
      "name": "label",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "note": {
      "name": "note",
      "minLength": 1,
      "required": true,
      "maxLength": 500
    }
  },
  "saveLookCapture": {
    "imageBase64": {
      "name": "imageBase64",
      "minLength": 100,
      "required": true,
      "maxLength": 4000000
    },
    "mimeType": {
      "name": "mimeType"
    },
    "label": {
      "name": "label",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "note": {
      "name": "note",
      "minLength": 1,
      "required": true,
      "maxLength": 500
    }
  },
  "updateCaptureLabel": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "label": {
      "name": "label",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "note": {
      "name": "note",
      "minLength": 1,
      "maxLength": 500
    }
  },
  "listCaptures": {
    "limit": {
      "name": "limit",
      "type": "number",
      "step": 1,
      "min": 1,
      "max": 100
    }
  },
  "deleteCapture": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "saveInterface": {
    "name": {
      "name": "name",
      "minLength": 1,
      "required": true,
      "maxLength": 60
    },
    "elementsJson": {
      "name": "elementsJson",
      "minLength": 2,
      "required": true,
      "maxLength": 200000
    }
  },
  "listInterfaces": {
    "limit": {
      "name": "limit",
      "type": "number",
      "step": 1,
      "min": 1,
      "max": 100
    }
  },
  "deleteInterface": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "getCanvasMemory": {},
  "saveCanvasMemory": {
    "slots": {
      "html": {
        "name": "html",
        "maxLength": 24000
      },
      "css": {
        "name": "css",
        "maxLength": 16000
      },
      "js": {
        "name": "js",
        "maxLength": 24000
      }
    },
    "summary": {
      "name": "summary",
      "minLength": 1,
      "maxLength": 400
    },
    "dockWindowId": {
      "name": "dockWindowId",
      "type": "number",
      "step": 1,
      "min": 1
    }
  },
  "clearCanvasMemory": {},
  "getWallpaper": {},
  "setWallpaper": {
    "intro": {
      "name": "intro"
    },
    "canvas": {
      "name": "canvas"
    }
  },
  "getCanvasTabs": {},
  "saveCanvasTabs": {
    "tabs": {
      "id": {
        "name": "id",
        "minLength": 1,
        "maxLength": 64
      },
      "name": {
        "name": "name",
        "minLength": 1,
        "maxLength": 80
      },
      "slots": {
        "html": {
          "name": "html",
          "maxLength": 24000
        },
        "css": {
          "name": "css",
          "maxLength": 16000
        },
        "js": {
          "name": "js",
          "maxLength": 24000
        }
      },
      "dockWindowId": {
        "name": "dockWindowId",
        "type": "number",
        "step": 1,
        "min": 1
      },
      "libraryId": {
        "name": "libraryId",
        "minLength": 1,
        "maxLength": 64
      }
    },
    "activeTabId": {
      "name": "activeTabId",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "repairSavedScripts": {},
  "saveDockWindow": {
    "name": {
      "name": "name",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "list": {
      "name": "list"
    },
    "slotsJson": {
      "name": "slotsJson",
      "minLength": 2,
      "required": true,
      "maxLength": 80000
    },
    "thumbGlyph": {
      "name": "thumbGlyph",
      "minLength": 1,
      "required": true,
      "maxLength": 8
    },
    "thumbColor": {
      "name": "thumbColor"
    },
    "thumbAnim": {
      "name": "thumbAnim"
    }
  },
  "listDockWindows": {
    "limit": {
      "name": "limit",
      "type": "number",
      "step": 1,
      "min": 1,
      "max": 100
    }
  },
  "deleteDockWindow": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "updateDockWindowThumb": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "thumbGlyph": {
      "name": "thumbGlyph",
      "minLength": 1,
      "required": true,
      "maxLength": 8
    },
    "thumbColor": {
      "name": "thumbColor"
    },
    "thumbAnim": {
      "name": "thumbAnim"
    }
  },
  "updateDockWindow": {
    "id": {
      "name": "id",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "list": {
      "name": "list"
    },
    "name": {
      "name": "name",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "slotsJson": {
      "name": "slotsJson",
      "minLength": 2,
      "required": true,
      "maxLength": 80000
    },
    "thumbGlyph": {
      "name": "thumbGlyph",
      "minLength": 1,
      "required": true,
      "maxLength": 8
    },
    "thumbColor": {
      "name": "thumbColor"
    },
    "thumbAnim": {
      "name": "thumbAnim"
    }
  }
};

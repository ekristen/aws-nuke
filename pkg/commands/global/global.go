package global

import (
	"context"
	"fmt"
	"path"
	"runtime"

	"github.com/sirupsen/logrus"
	"github.com/urfave/cli/v3"

	"github.com/ekristen/libnuke/pkg/log"
)

func Flags() []cli.Flag {
	globalFlags := []cli.Flag{
		&cli.StringFlag{
			Name:    "log-level",
			Usage:   "Log Level",
			Aliases: []string{"l"},
			Sources: cli.EnvVars("LOGLEVEL", "AWS_NUKE_LOG_LEVEL"),
			Value:   "info",
		},
		&cli.BoolFlag{
			Name:    "log-caller",
			Usage:   "log the caller (aka line number and file)",
			Sources: cli.EnvVars("AWS_NUKE_LOG_CALLER"),
		},
		&cli.BoolFlag{
			Name:    "log-disable-colors",
			Usage:   "disable log coloring",
			Aliases: []string{"log-disable-color"},
			Sources: cli.EnvVars("AWS_NUKE_LOG_DISABLE_COLORS"),
		},
		&cli.BoolFlag{
			Name:    "log-force-colors",
			Usage:   "force enable log output to always show colors",
			Sources: cli.EnvVars("AWS_NUKE_LOG_FORCE_COLORS"),
		},
		&cli.BoolFlag{
			Name:  "log-full-timestamp",
			Usage: "force log output to always show full timestamp",
		},
		&cli.StringFlag{
			Name:    "log-format",
			Usage:   "log format",
			Value:   "standard",
			Sources: cli.EnvVars("AWS_NUKE_LOG_FORMAT"),
		},
		&cli.BoolFlag{
			Name:    "json",
			Usage:   "output as json, shorthand for --log-format=json",
			Sources: cli.EnvVars("AWS_NUKE_LOG_FORMAT_JSON"),
		},
	}

	return globalFlags
}

func Before(ctx context.Context, c *cli.Command) (context.Context, error) {
	formatter := &logrus.TextFormatter{
		ForceColors:   c.Bool("log-force-colors"),
		DisableColors: c.Bool("log-disable-color"),
		FullTimestamp: c.Bool("log-full-timestamp"),
	}
	if c.Bool("log-caller") {
		logrus.SetReportCaller(true)

		formatter.CallerPrettyfier = func(f *runtime.Frame) (string, string) {
			return "", fmt.Sprintf("%s:%d", path.Base(f.File), f.Line)
		}
	}

	logFormatter := &log.CustomFormatter{
		FallbackFormatter: formatter,
	}

	if c.Bool("json") {
		_ = c.Set("log-format", "json")
	}

	var selectedFormatter logrus.Formatter
	var stripHandler bool
	switch c.String("log-format") {
	case "json":
		selectedFormatter = &logrus.JSONFormatter{
			DisableHTMLEscape: true,
		}
		stripHandler = true
	case "kv":
		selectedFormatter = &logrus.TextFormatter{
			DisableColors: true,
			FullTimestamp: true,
		}
	default:
		selectedFormatter = logFormatter
	}

	level := logrus.InfoLevel
	switch c.String("log-level") {
	case "trace":
		level = logrus.TraceLevel
	case "debug":
		level = logrus.DebugLevel
	case "info":
		level = logrus.InfoLevel
	case "warn":
		level = logrus.WarnLevel
	case "error":
		level = logrus.ErrorLevel
	}

	if level < logrus.InfoLevel {
		// Keep logrus emitting up to InfoLevel so user-facing run output
		// (println entries and resource state lines) still renders when
		// warning/info diagnostic logs are suppressed.
		logrus.SetLevel(logrus.InfoLevel)
		logrus.SetFormatter(&levelFilterFormatter{
			minLevel:     level,
			inner:        selectedFormatter,
			stripHandler: stripHandler,
		})
	} else {
		logrus.SetLevel(level)
		if stripHandler {
			// note: this is a hack to remove the _handler key from the log output
			logrus.AddHook(&StructuredHook{})
		}
		logrus.SetFormatter(selectedFormatter)
	}

	return ctx, nil
}

type levelFilterFormatter struct {
	minLevel     logrus.Level
	inner        logrus.Formatter
	stripHandler bool
}

func (f *levelFilterFormatter) Format(entry *logrus.Entry) ([]byte, error) {
	if entry == nil {
		return nil, nil
	}

	if entry.Level > f.minLevel && !isRunOutput(entry) {
		return nil, nil
	}

	if f.stripHandler && entry.Data != nil {
		delete(entry.Data, "_handler")
	}

	return f.inner.Format(entry)
}

func isRunOutput(entry *logrus.Entry) bool {
	if entry == nil || entry.Data == nil {
		return false
	}

	if handler, ok := entry.Data["_handler"].(string); ok && handler == "println" {
		return true
	}

	_, hasState := entry.Data["state_code"]
	_, hasType := entry.Data["type"]
	_, hasOwner := entry.Data["owner"]

	return hasState && hasType && hasOwner
}

type StructuredHook struct {
}

func (h *StructuredHook) Levels() []logrus.Level {
	return logrus.AllLevels
}

func (h *StructuredHook) Fire(e *logrus.Entry) error {
	if e.Data == nil {
		return nil
	}

	delete(e.Data, "_handler")

	return nil
}

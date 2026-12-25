package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3AppResource = "AmplifyGen3App"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3AppResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3App{},
		Lister:   &AmplifyGen3AppLister{},
		// Domains are mapped to environments, and environments belong to the app.
		DependsOn: []string{
			AmplifyGen3DomainAssociationResource,
			AmplifyGen3EnvironmentResource,
		},
		AlternativeResource: "AWS::AmplifyGen3::App",
	})
}

type AmplifyGen3AppLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3AppLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListAppsPaginator(svc, &amplifygen3.ListAppsInput{
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.Apps {
			resources = append(resources, &AmplifyGen3App{
				svc:       svc,
				Name:      item.AppName,
				ARN:       item.AppArn,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      amplifyGen3Tags(ctx, svc, opts.Logger, item.AppArn),
			})
		}
	}

	return resources, nil
}

// AmplifyGen3App is an Amplify Gen 3 app. Deleting it also deletes its environments, deployments and
// backend, but not its integrations, Git connections or network connectors.
type AmplifyGen3App struct {
	svc AmplifyGen3API

	Name      *string           `description:"The name of the app"`
	ARN       *string           `description:"The ARN of the app"`
	CreatedAt *time.Time        `description:"The time that the app was created"`
	UpdatedAt *time.Time        `description:"The time that the app was last updated"`
	Tags      map[string]string `description:"The tags associated with the app"`

	// deleteAttempts counts the deletes Amplify accepted in this run. It is never reset.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last accepted delete.
	waitChecks int
	// removeErr is the error of the last Remove, unless it succeeded. HandleWait reports it.
	removeErr error
}

func (r *AmplifyGen3App) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = amplifyGen3RemoveFailure(err)

	return err
}

func (r *AmplifyGen3App) remove(ctx context.Context) error {
	if r.deleteAttempts >= amplifyGen3MaxDeleteAttempts {
		return fmt.Errorf("app deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteApp(ctx, &amplifygen3.DeleteAppInput{
		AppName: r.Name,
	})
	if err == nil {
		r.deleteAttempts++
		r.waitChecks = 0
		return nil
	}
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict, is returned as is to be retried.
	return err
}

// HandleWait waits until the app is gone. The app has no status, and the delete finishes in the background,
// so it checks GetApp until the app is not found, up to amplifyGen3MaxWaitChecks times per delete. If the
// last Remove failed, nothing is being deleted, so that error is returned.
func (r *AmplifyGen3App) HandleWait(ctx context.Context) error {
	_, err := r.svc.GetApp(ctx, &amplifygen3.GetAppInput{
		AppName: r.Name,
	})
	if amplifyGen3IsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	if r.removeErr != nil {
		return r.removeErr
	}

	r.waitChecks++

	return amplifyGen3WaitError(r.waitChecks, "app still exists")
}

func (r *AmplifyGen3App) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3App) String() string {
	return ptr.ToString(r.Name)
}
